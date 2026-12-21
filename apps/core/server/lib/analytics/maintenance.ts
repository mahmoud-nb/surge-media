import {
  addDays,
  ANALYTICS_DAYS_KEPT,
  API_COUNTERS,
  ANALYTICS_HOURS_KEPT,
  hourKey,
  MEDIA_COUNTERS,
  monthOfDay,
  SPACE_COUNTERS,
} from '#shared/utils/analytics'
import { readDatabaseEnv, type DatabaseProvider } from '#shared/database'
import type { PrismaClient } from '../../generated/prisma/client'
import { createAnalyticsCalendar } from './calendar'
import { API_USAGE, MEDIA_USAGE, SPACE_USAGE, USAGE_BREAKDOWN } from './flush'
import { useAnalyticsSettings } from './settings'
import { buildIncrementStatement, type SqlValue } from './sql'

/**
 * Cumul et rétention des statistiques (architecture-analytics § 6.5), toutes les heures sur le serveur web :
 *   - jours de plus de 90 jours → mois, par lots dans une transaction qui supprime d'abord les lignes lues (en
 *     vérifiant leur nombre) puis ajoute leur somme au mois : deux instances qui traitent le même lot ne cumulent
 *     jamais deux fois (la seconde ne supprime rien et annule) ;
 *   - heures de plus de 48 h, mois au-delà de la rétention : supprimés ;
 *   - lignes des médias et des projets qui n'existent plus : supprimées (appels de l'API compris ; ceux d'un
 *     identifiant supprimé sont gardés, AN5).
 */

const BATCH = 500

export interface MaintenanceReport {
  rolledUp: number
  deleted: number
  at: number
  durationMs: number
}

let lastReport: MaintenanceReport | null = null

export function lastAnalyticsMaintenance(): MaintenanceReport | null {
  return lastReport
}

/** Bornes du jour : jours < `dayCutoff` cumulés, heures < `hourCutoff` et mois < `monthCutoff` supprimés. */
export function maintenanceCutoffs(now: number, dayKey: (ms: number) => number, retentionDays: number) {
  const today = dayKey(now)
  return {
    dayCutoff: addDays(today, -ANALYTICS_DAYS_KEPT),
    hourCutoff: hourKey(now - ANALYTICS_HOURS_KEPT * 3_600_000),
    monthCutoff: monthOfDay(addDays(today, -retentionDays)),
  }
}

type Row = Record<string, unknown>

/** Cumule en mois les jours d'une table antérieurs à `dayCutoff`. */
async function rollUp(
  prisma: PrismaClient,
  provider: DatabaseProvider,
  table: typeof SPACE_USAGE,
  counters: readonly string[],
  find: (cutoff: number) => Promise<Row[]>,
  remove: (tx: PrismaClient, rows: Row[]) => Promise<number>,
  dayCutoff: number,
): Promise<number> {
  let total = 0
  let conflicts = 0
  for (;;) {
    const rows = await find(dayCutoff)
    if (rows.length === 0) return total
    const monthRows: SqlValue[][] = rows.map(row => [
      ...table.keys.map(key => key === 'bucket' ? 'month' : key === 'period' ? monthOfDay(Number(row.period)) : String(row[key])),
      ...counters.map(counter => Number(row[counter] ?? 0)),
    ])
    const statement = buildIncrementStatement(provider, table, monthRows)!
    const done = await prisma.$transaction(async (tx) => {
      const removed = await remove(tx as unknown as PrismaClient, rows)
      // Lot déjà traité (en partie) par une autre instance : rien n'est cumulé, le lot suivant est relu.
      if (removed !== rows.length) throw new RollupConflict()
      await tx.$executeRawUnsafe(statement.sql, ...statement.params)
      return true
    }).catch((error: unknown) => {
      if (error instanceof RollupConflict) return false
      throw error
    })
    if (done) {
      total += rows.length
      conflicts = 0
    }
    // Conflits répétés : l'autre instance cumule ; reprise à la prochaine maintenance.
    else if (++conflicts >= 3) return total
    await new Promise<void>(resolve => setImmediate(resolve))
  }
}

class RollupConflict extends Error {}

/** Lignes des médias supprimés et des projets disparus. */
async function removeOrphans(prisma: PrismaClient): Promise<number> {
  let deleted = 0
  const [spaces, apiSpaces] = await Promise.all([prisma.spaceUsage.groupBy({ by: ['space'] }), prisma.apiUsage.groupBy({ by: ['space'] })])
  const projectIds = [...new Set([...spaces, ...apiSpaces].map(({ space }) => space))].filter(space => space.startsWith('project:')).map(space => space.slice(8))
  if (projectIds.length > 0) {
    const existing = new Set((await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true } })).map(({ id }) => id))
    const gone = projectIds.filter(id => !existing.has(id)).map(id => `project:${id}`)
    if (gone.length > 0) {
      const where = { space: { in: gone } }
      const counts = await Promise.all([
        prisma.spaceUsage.deleteMany({ where }),
        prisma.usageBreakdown.deleteMany({ where }),
        prisma.mediaUsage.deleteMany({ where }),
        prisma.apiUsage.deleteMany({ where }),
      ])
      deleted += counts.reduce((sum, { count }) => sum + count, 0)
    }
  }
  // Médias : par pages de 1 000 identifiants distincts.
  let cursor: string | undefined
  for (;;) {
    const page = await prisma.mediaUsage.groupBy({
      by: ['mediaId'],
      where: cursor ? { mediaId: { gt: cursor } } : undefined,
      orderBy: { mediaId: 'asc' },
      take: 1000,
    })
    if (page.length === 0) break
    const ids = page.map(({ mediaId }) => mediaId)
    const existing = new Set((await prisma.media.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(({ id }) => id))
    const gone = ids.filter(id => !existing.has(id))
    if (gone.length > 0) deleted += (await prisma.mediaUsage.deleteMany({ where: { mediaId: { in: gone } } })).count
    cursor = ids.at(-1)
    if (page.length < 1000) break
  }
  return deleted
}

export async function runAnalyticsMaintenance(now = Date.now()): Promise<MaintenanceReport> {
  const started = performance.now()
  const settings = useAnalyticsSettings()
  const calendar = createAnalyticsCalendar(settings.timeZone)
  const { dayCutoff, hourCutoff, monthCutoff } = maintenanceCutoffs(now, calendar.dayKey, settings.retentionDays)
  const prisma = await usePrisma()
  const { provider } = readDatabaseEnv()
  const order = { period: 'asc' } as const

  let rolledUp = 0
  rolledUp += await rollUp(prisma, provider, SPACE_USAGE, SPACE_COUNTERS,
    cutoff => prisma.spaceUsage.findMany({ where: { bucket: 'day', period: { lt: cutoff } }, orderBy: [order, { space: 'asc' }], take: BATCH }),
    async (tx, rows) => (await tx.spaceUsage.deleteMany({ where: { OR: rows.map(row => ({ space: String(row.space), bucket: 'day', period: Number(row.period) })) } })).count,
    dayCutoff)
  rolledUp += await rollUp(prisma, provider, MEDIA_USAGE, MEDIA_COUNTERS,
    cutoff => prisma.mediaUsage.findMany({ where: { bucket: 'day', period: { lt: cutoff } }, orderBy: [order, { mediaId: 'asc' }, { space: 'asc' }], take: BATCH }),
    async (tx, rows) => (await tx.mediaUsage.deleteMany({ where: { OR: rows.map(row => ({ mediaId: String(row.mediaId), space: String(row.space), bucket: 'day', period: Number(row.period) })) } })).count,
    dayCutoff)
  rolledUp += await rollUp(prisma, provider, USAGE_BREAKDOWN, ['requests', 'bytes'],
    cutoff => prisma.usageBreakdown.findMany({ where: { bucket: 'day', period: { lt: cutoff } }, orderBy: [order, { space: 'asc' }, { dimension: 'asc' }, { value: 'asc' }], take: BATCH }),
    async (tx, rows) => (await tx.usageBreakdown.deleteMany({
      where: { OR: rows.map(row => ({ space: String(row.space), bucket: 'day', period: Number(row.period), dimension: String(row.dimension), value: String(row.value) })) },
    })).count,
    dayCutoff)
  rolledUp += await rollUp(prisma, provider, API_USAGE, API_COUNTERS,
    cutoff => prisma.apiUsage.findMany({ where: { bucket: 'day', period: { lt: cutoff } }, orderBy: [order, { space: 'asc' }, { credential: 'asc' }, { route: 'asc' }, { status: 'asc' }], take: BATCH }),
    async (tx, rows) => (await tx.apiUsage.deleteMany({
      where: { OR: rows.map(row => ({ space: String(row.space), bucket: 'day', period: Number(row.period), credential: String(row.credential), route: String(row.route), status: Number(row.status) })) },
    })).count,
    dayCutoff)

  const month = { bucket: 'month', period: { lt: monthCutoff } }
  const deletions = await Promise.all([
    prisma.spaceUsage.deleteMany({ where: { bucket: 'hour', period: { lt: hourCutoff } } }),
    prisma.spaceUsage.deleteMany({ where: month }),
    prisma.mediaUsage.deleteMany({ where: month }),
    prisma.usageBreakdown.deleteMany({ where: month }),
    prisma.apiUsage.deleteMany({ where: { bucket: 'hour', period: { lt: hourCutoff } } }),
    prisma.apiUsage.deleteMany({ where: month }),
  ])
  let deleted = deletions.reduce((sum, { count }) => sum + count, 0)
  deleted += await removeOrphans(prisma)

  lastReport = { rolledUp, deleted, at: Date.now(), durationMs: performance.now() - started }
  return lastReport
}
