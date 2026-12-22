import { readDatabaseEnv } from '#shared/database'
import {
  addDays,
  addMonths,
  ANALYTICS_OTHER_VALUE,
  hourKey,
  hourStart,
  MEDIA_COUNTERS,
  monthOfDay,
  SPACE_COUNTERS,
  STATS_TOP_MEDIA_MAX,
  type AnalyticsDimension,
  type AnalyticsPeriod,
  type MediaCounter,
  type SpaceCounter,
  type TopMediaSort,
} from '#shared/utils/analytics'
import type { MediaKind } from '#shared/utils/media'
import { hasPermission, hasScope, spaceScopes } from '#shared/utils/permissions'
import type { User } from '../../generated/prisma/client'
import { createLruCache } from '../cache/lru'
import { createAnalyticsCalendar } from './calendar'
import { mediaSpace } from './collector'
import { useAnalyticsSettings } from './settings'
import { buildTopMediaStatement } from './sql'

/**
 * Lecture des statistiques pour l'administration (architecture-analytics § 9) : séries et totaux d'un espace (ou de
 * tous les espaces lisibles), médias les plus servis, répartitions, bloc « Diffusion » d'un média. Requêtes groupées
 * sur les index `(space, bucket, period)` ; à une minute près (dernier vidage de chaque processus).
 */

/** Espaces dont on lit les statistiques ; null = tous (permission `projects:all` et bibliothèque lisible). */
export type StatsScope = string[] | null

export interface StatsSpaces {
  /** Vue « Tous » : au moins deux espaces lisibles. */
  all: boolean
  library: boolean
  projects: { id: string, name: string, archived: boolean }[]
}

/** Espaces lisibles (`media:read`), projets archivés compris : leurs médias ont pu être servis. */
export async function listStatsSpaces(user: Pick<User, 'id' | 'role'>): Promise<StatsSpaces> {
  const prisma = await usePrisma()
  const seesAll = hasPermission(user.role, 'projects:all')
  const rows = await prisma.project.findMany({
    where: seesAll ? {} : { members: { some: { userId: user.id } } },
    select: { id: true, name: true, archivedAt: true, members: { where: { userId: user.id }, select: { role: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  const projects = rows
    .filter(row => hasScope(spaceScopes(user.role, { type: 'project', memberRole: row.members[0]?.role, archived: row.archivedAt !== null }), 'media:read'))
    .map(row => ({ id: row.id, name: row.name, archived: row.archivedAt !== null }))
  const library = hasScope(spaceScopes(user.role, { type: 'library' }), 'media:read')
  return { all: (library ? 1 : 0) + projects.length > 1, library, projects }
}

/**
 * Espaces d'une demande : `all`, `library` ou un identifiant de projet. 404 si l'espace est invisible (comme les
 * autres routes de l'administration). `all` d'un compte `projects:all` qui lit la bibliothèque : aucun filtre.
 */
export async function resolveStatsScope(user: Pick<User, 'id' | 'role'>, space: string): Promise<StatsScope> {
  const spaces = await listStatsSpaces(user)
  if (space === 'all') {
    if (spaces.library && hasPermission(user.role, 'projects:all')) return null
    return [...(spaces.library ? ['library'] : []), ...spaces.projects.map(project => mediaSpace(project.id))]
  }
  if (space === 'library') {
    if (!spaces.library) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    return ['library']
  }
  if (!spaces.projects.some(project => project.id === space)) throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  return [mediaSpace(space)]
}

export type StatsInterval = 'hour' | 'day' | 'month'

export interface StatsRange {
  interval: StatsInterval
  /** Clés des points de la série, dans l'ordre (`AAAAMMJJHH` UTC, `AAAAMMJJ` ou `AAAAMM` dans le fuseau). */
  keys: number[]
  /** Jours lus pour les médias et les répartitions (24 h : hier et aujourd'hui). */
  days: { from: number, to: number }
  /** Mois cumulés lus en plus des jours (12 mois). */
  months: { from: number, to: number } | null
}

const PERIOD_DAYS: Record<'7d' | '30d' | '90d', number> = { '7d': 7, '30d': 30, '90d': 90 }

export function statsRange(period: AnalyticsPeriod, now: number, dayKey: (ms: number) => number): StatsRange {
  const today = dayKey(now)
  if (period === '24h') {
    const keys = Array.from({ length: 24 }, (_, index) => hourKey(now - (23 - index) * 3_600_000))
    return { interval: 'hour', keys, days: { from: addDays(today, -1), to: today }, months: null }
  }
  if (period === '12m') {
    const last = monthOfDay(today)
    const keys = Array.from({ length: 12 }, (_, index) => addMonths(last, index - 11))
    return { interval: 'month', keys, days: { from: keys[0]! * 100 + 1, to: today }, months: { from: keys[0]!, to: last } }
  }
  const count = PERIOD_DAYS[period]
  const keys = Array.from({ length: count }, (_, index) => addDays(today, index - (count - 1)))
  return { interval: 'day', keys, days: { from: keys[0]!, to: today }, months: null }
}

export function useStatsRange(period: AnalyticsPeriod, now = Date.now()): StatsRange & { timeZone: string } {
  const { timeZone } = useAnalyticsSettings()
  return { ...statsRange(period, now, createAnalyticsCalendar(timeZone).dayKey), timeZone }
}

type Totals = Record<SpaceCounter, number>
export type StatsPoint = Totals & { key: number, start: number | null }

function emptyTotals(): Totals {
  return Object.fromEntries(SPACE_COUNTERS.map(counter => [counter, 0])) as Totals
}

function sumOf<C extends string>(counters: readonly C[]) {
  return Object.fromEntries(counters.map(counter => [counter, true])) as Record<C, true>
}

function readSums<C extends string>(counters: readonly C[], sums: Partial<Record<string, bigint | number | null>>): Record<C, number> {
  return Object.fromEntries(counters.map(counter => [counter, Number(sums[counter] ?? 0)])) as Record<C, number>
}

const spaceWhere = (scope: StatsScope) => scope === null ? {} : { space: { in: scope } }

/** Série et totaux d'une période. */
export async function readStatsSeries(scope: StatsScope, range: StatsRange) {
  const points = new Map<number, Totals>(range.keys.map(key => [key, emptyTotals()]))
  if (scope?.length !== 0) {
    const prisma = await usePrisma()
    const space = spaceWhere(scope)
    const add = (key: number, sums: Partial<Record<string, bigint | number | null>>) => {
      const point = points.get(key)
      if (!point) return
      const values = readSums(SPACE_COUNTERS, sums)
      for (const counter of SPACE_COUNTERS) point[counter] += values[counter]
    }
    if (range.interval === 'hour') {
      const rows = await prisma.spaceUsage.groupBy({ by: ['period'], where: { ...space, bucket: 'hour', period: { gte: range.keys[0]!, lte: range.keys.at(-1)! } }, _sum: sumOf(SPACE_COUNTERS) })
      for (const row of rows) add(row.period, row._sum)
    }
    else {
      const rows = await prisma.spaceUsage.groupBy({ by: ['period'], where: { ...space, bucket: 'day', period: { gte: range.days.from, lte: range.days.to } }, _sum: sumOf(SPACE_COUNTERS) })
      for (const row of rows) add(range.interval === 'month' ? monthOfDay(row.period) : row.period, row._sum)
      if (range.months) {
        const months = await prisma.spaceUsage.groupBy({ by: ['period'], where: { ...space, bucket: 'month', period: { gte: range.months.from, lte: range.months.to } }, _sum: sumOf(SPACE_COUNTERS) })
        for (const row of months) add(row.period, row._sum)
      }
    }
  }
  const series: StatsPoint[] = range.keys.map(key => ({ key, start: range.interval === 'hour' ? hourStart(key) : null, ...points.get(key)! }))
  const totals = emptyTotals()
  for (const point of series) for (const counter of SPACE_COUNTERS) totals[counter] += point[counter]
  return { series, totals }
}

/** Conditions de période des lignes des médias et des répartitions (jours, plus les mois cumulés sur 12 mois). */
function detailPeriods(range: StatsRange) {
  const days = { bucket: 'day', period: { gte: range.days.from, lte: range.days.to } }
  return range.months ? { OR: [days, { bucket: 'month', period: { gte: range.months.from, lte: range.months.to } }] } : days
}

export type TopMedia = { mediaId: string } & Record<MediaCounter, number>

/**
 * Classements gardés en mémoire. Un classement additionne une ligne par média et par jour : 1,3 s pour 10 000 médias
 * servis chaque jour pendant 90 jours, pendant lesquelles SQLite fige tout le processus (image demandée comprise). Durée
 * de vie proportionnelle au calcul (200 fois, 5 min au plus) : toujours à jour sur une petite installation, et moins de
 * 1 % du temps passé à recalculer un même classement sur une grande.
 */
const TOP_MEDIA_TTL_FACTOR = 200
const TOP_MEDIA_TTL_MAX_MS = 5 * 60_000
const topMediaCache = createLruCache<TopMedia[]>({ max: 200, ttlMs: TOP_MEDIA_TTL_MAX_MS })
const topMediaPending = new Map<string, Promise<TopMedia[]>>()
/** Change à chaque effacement : un classement commencé avant n'est pas gardé. */
let topMediaGeneration = 0

/** Au-delà (export CSV), tous les compteurs sont lus en une requête et le résultat n'est pas gardé en mémoire. */
const TOP_MEDIA_PAGE_MAX = 200

/** Oublie les classements gardés (statistiques effacées). */
export function forgetTopMedia(): void {
  topMediaGeneration++
  topMediaCache.clear()
  topMediaPending.clear()
}

/**
 * Médias les plus servis : identifiants et compteurs (50 par défaut ; `skip` : pages de l'API v1), au plus vieux de
 * 5 minutes. Demandes simultanées d'un même classement : un seul calcul. Résultat partagé : ne pas le modifier. `kind` :
 * un seul genre, médias supprimés ou partis dans un espace non lu écartés (buildTopMediaStatement).
 */
export async function readTopMedia(scope: StatsScope, range: StatsRange, sort: TopMediaSort, limit = STATS_TOP_MEDIA_MAX, skip = 0, kind?: MediaKind): Promise<readonly TopMedia[]> {
  if (scope?.length === 0) return []
  if (limit > TOP_MEDIA_PAGE_MAX) return rankMedia(scope, range, sort, limit, skip, kind)
  const key = JSON.stringify([scope && [...scope].sort(), range.days, range.months, sort, limit, skip, kind ?? null])
  const cached = topMediaCache.get(key)
  if (cached) return cached
  let pending = topMediaPending.get(key)
  if (!pending) {
    const generation = topMediaGeneration
    const started = performance.now()
    pending = rankMedia(scope, range, sort, limit, skip, kind).then((rows) => {
      const ttl = Math.min(TOP_MEDIA_TTL_MAX_MS, Math.round((performance.now() - started) * TOP_MEDIA_TTL_FACTOR))
      if (generation === topMediaGeneration) topMediaCache.set(key, rows, ttl)
      return rows
    })
    const own = pending
    const forget = () => {
      if (topMediaPending.get(key) === own) topMediaPending.delete(key)
    }
    own.then(forget, forget)
    topMediaPending.set(key, own)
  }
  return pending
}

async function rankMedia(scope: StatsScope, range: StatsRange, sort: TopMediaSort, limit: number, skip: number, kind: MediaKind | undefined): Promise<TopMedia[]> {
  const prisma = await usePrisma()
  const paged = limit <= TOP_MEDIA_PAGE_MAX
  // Une page : le rang seul d'abord (moitié moins de temps que les 17 sommes de tous les médias).
  const summed: readonly MediaCounter[] = paged ? [sort] : MEDIA_COUNTERS
  let rows: { mediaId: string, _sum: Partial<Record<string, bigint | number | null>> }[]
  if (kind) {
    const statement = buildTopMediaStatement(readDatabaseEnv().provider, { counters: summed, sort, kind, spaces: scope, days: range.days, months: range.months, limit, skip })
    const found = await prisma.$queryRawUnsafe<({ mediaId: string } & Record<string, bigint | number | null>)[]>(statement.sql, ...statement.params)
    rows = found.map(({ mediaId, ...sums }) => ({ mediaId, _sum: sums }))
  }
  else {
    const groups = await prisma.mediaUsage.groupBy({
      by: ['mediaId'],
      where: { ...spaceWhere(scope), ...detailPeriods(range) },
      _sum: paged ? sumOf([sort]) : sumOf(MEDIA_COUNTERS),
      orderBy: [{ _sum: { [sort]: 'desc' } }, { mediaId: 'asc' }],
      skip,
      take: limit,
    })
    rows = groups
  }
  const counters = paged ? await readMediaCounters(scope, range, rows.map(row => row.mediaId)) : null
  return rows
    .map(row => ({ mediaId: row.mediaId, ...(counters?.get(row.mediaId) ?? readSums(MEDIA_COUNTERS, row._sum)) }))
    // Classement par vues ou lectures : les médias qui en ont ; sinon tout média servi ou vu (CDN devant le serveur).
    .filter(row => sort === 'views' || sort === 'plays'
      ? row[sort] > 0
      : row.requests > 0 || row.bytes > 0 || row.notModified > 0 || row.views > 0 || row.plays > 0)
}

/**
 * Tous les compteurs de quelques médias sur la période. Lus par la clé primaire (`mediaId` d'abord), période filtrée
 * ici : avec la période dans la requête, SQLite repartirait de l'index des périodes et relirait tous les médias.
 */
async function readMediaCounters(scope: StatsScope, range: StatsRange, mediaIds: string[]): Promise<Map<string, Record<MediaCounter, number>>> {
  const totals = new Map<string, Record<MediaCounter, number>>()
  if (mediaIds.length === 0) return totals
  const prisma = await usePrisma()
  const rows = await prisma.mediaUsage.groupBy({
    by: ['mediaId', 'bucket', 'period'],
    where: { mediaId: { in: mediaIds }, ...spaceWhere(scope) },
    _sum: sumOf(MEDIA_COUNTERS),
  })
  for (const row of rows) {
    const bounds = row.bucket === 'day' ? range.days : row.bucket === 'month' ? range.months : null
    if (!bounds || row.period < bounds.from || row.period > bounds.to) continue
    const sums = readSums(MEDIA_COUNTERS, row._sum)
    const total = totals.get(row.mediaId)
    if (total) for (const counter of MEDIA_COUNTERS) total[counter] += sums[counter]
    else totals.set(row.mediaId, sums)
  }
  return totals
}

export const BREAKDOWN_LIMIT = 20

/** Répartition d'une dimension : 20 premières valeurs (toutes pour un export), le reste dans « (autres) ». */
export async function readBreakdown(scope: StatsScope, range: StatsRange, dimension: AnalyticsDimension, limit = BREAKDOWN_LIMIT) {
  if (scope?.length === 0) return { values: [], total: { requests: 0, bytes: 0 } }
  const prisma = await usePrisma()
  const rows = await prisma.usageBreakdown.groupBy({
    by: ['value'],
    where: { ...spaceWhere(scope), dimension, ...detailPeriods(range) },
    _sum: { requests: true, bytes: true },
  })
  const values = rows
    .map(row => ({ value: row.value, requests: Number(row._sum.requests ?? 0), bytes: Number(row._sum.bytes ?? 0) }))
    .sort((a, b) => b.requests - a.requests || b.bytes - a.bytes || a.value.localeCompare(b.value))
  const total = values.reduce((sum, row) => ({ requests: sum.requests + row.requests, bytes: sum.bytes + row.bytes }), { requests: 0, bytes: 0 })
  const head = values.filter(row => row.value !== ANALYTICS_OTHER_VALUE).slice(0, limit)
  const kept = new Set(head.map(row => row.value))
  const rest = values.filter(row => !kept.has(row.value)).reduce((sum, row) => ({ requests: sum.requests + row.requests, bytes: sum.bytes + row.bytes }), { requests: 0, bytes: 0 })
  return { values: rest.requests || rest.bytes ? [...head, { value: ANALYTICS_OTHER_VALUE, ...rest }] : head, total }
}

/** Bornes d'un mois clos : ses jours, et son cumul si la maintenance l'a déjà fait (jamais les deux pour une ligne). */
export function monthRange(month: number): StatsRange {
  return { interval: 'month', keys: [month], days: { from: month * 100 + 1, to: month * 100 + 31 }, months: { from: month, to: month } }
}

/** Requêtes et octets de chaque espace d'une période, du plus servi au moins servi (rapport mensuel). */
export async function readSpaceTotals(scope: StatsScope, range: StatsRange): Promise<{ space: string, requests: number, bytes: number }[]> {
  if (scope?.length === 0) return []
  const prisma = await usePrisma()
  const rows = await prisma.spaceUsage.groupBy({ by: ['space'], where: { ...spaceWhere(scope), ...detailPeriods(range) }, _sum: { requests: true, bytes: true } })
  return rows
    .map(row => ({ space: row.space, requests: Number(row._sum.requests ?? 0), bytes: Number(row._sum.bytes ?? 0) }))
    .filter(row => row.requests > 0 || row.bytes > 0)
    .sort((a, b) => b.requests - a.requests || b.bytes - a.bytes || a.space.localeCompare(b.space))
}

export const MEDIA_STATS_DAYS = 30

/** Bloc « Diffusion » d'un média : 30 derniers jours, tous espaces confondus (un média déplacé garde son historique). */
export async function readMediaStats(mediaId: string, now = Date.now()) {
  const { timeZone } = useAnalyticsSettings()
  const today = createAnalyticsCalendar(timeZone).dayKey(now)
  const keys = Array.from({ length: MEDIA_STATS_DAYS }, (_, index) => addDays(today, index - (MEDIA_STATS_DAYS - 1)))
  const prisma = await usePrisma()
  const rows = await prisma.mediaUsage.groupBy({
    by: ['period'],
    where: { mediaId, bucket: 'day', period: { gte: keys[0]!, lte: today } },
    _sum: sumOf(MEDIA_COUNTERS),
  })
  const byDay = new Map(rows.map(row => [row.period, readSums(MEDIA_COUNTERS, row._sum)]))
  const empty = () => Object.fromEntries(MEDIA_COUNTERS.map(counter => [counter, 0])) as Record<MediaCounter, number>
  const series = keys.map(key => ({ key, ...(byDay.get(key) ?? empty()) }))
  const totals = empty()
  for (const point of series) for (const counter of MEDIA_COUNTERS) totals[counter] += point[counter]
  return { timeZone, series, totals }
}

/** Requêtes servies de chaque média ces 30 derniers jours (avertissement avant la corbeille ou la purge). */
export async function readRecentRequests(mediaIds: readonly string[], now = Date.now()): Promise<Map<string, number>> {
  if (mediaIds.length === 0) return new Map()
  const { timeZone } = useAnalyticsSettings()
  const today = createAnalyticsCalendar(timeZone).dayKey(now)
  const prisma = await usePrisma()
  const rows = await prisma.mediaUsage.groupBy({
    by: ['mediaId'],
    where: { mediaId: { in: [...mediaIds] }, bucket: 'day', period: { gte: addDays(today, -(MEDIA_STATS_DAYS - 1)), lte: today } },
    _sum: { requests: true, notModified: true },
  })
  return new Map(rows.map(row => [row.mediaId, Number(row._sum.requests ?? 0) + Number(row._sum.notModified ?? 0)]))
}

/** Seuil du point d'attention « liens signés expirés demandés » (hier et aujourd'hui). */
export const EXPIRED_LINKS_THRESHOLD = 100
/** Fenêtre du point d'attention « médias de la corbeille encore demandés » (jours). */
export const TRASH_REQUESTED_DAYS = 7

/**
 * Tableau de bord (architecture-analytics § 9.1) : carte « Diffusion (30 j) » sur les espaces lisibles, médias de la
 * corbeille encore demandés ces 7 derniers jours (espaces où l'on peut supprimer) et liens signés expirés demandés
 * hier et aujourd'hui, au-delà du seuil (projets dont on gère les identifiants). Les répartitions n'existent qu'à la
 * journée : « sur 24 h » devient « hier et aujourd'hui ». Null quand les statistiques sont coupées.
 */
export async function readDashboardDelivery(spaces: { read: StatsScope, delete: string[], credentials: string[] }, now = Date.now()) {
  if (!useAnalyticsSettings().enabled) return null
  const { timeZone } = useAnalyticsSettings()
  const today = createAnalyticsCalendar(timeZone).dayKey(now)
  const prisma = await usePrisma()
  const readable = spaces.read === null || spaces.read.length > 0
  const [delivery, trashed, expired] = await Promise.all([
    readable
      ? prisma.spaceUsage.aggregate({
          where: { ...spaceWhere(spaces.read), bucket: 'day', period: { gte: addDays(today, -(MEDIA_STATS_DAYS - 1)), lte: today } },
          _sum: { requests: true, bytes: true, savedBytes: true, streamStarts: true },
        })
      : null,
    spaces.delete.length
      ? prisma.spaceUsage.groupBy({
          by: ['space'],
          where: { space: { in: spaces.delete }, bucket: 'day', period: { gte: addDays(today, -(TRASH_REQUESTED_DAYS - 1)), lte: today }, trashed: { gt: 0 } },
          _sum: { trashed: true },
        })
      : [],
    spaces.credentials.length
      ? prisma.usageBreakdown.groupBy({
          by: ['space'],
          where: { space: { in: spaces.credentials }, bucket: 'day', period: { gte: addDays(today, -1), lte: today }, dimension: 'error', value: 'SIGNATURE_EXPIRED' },
          _sum: { requests: true },
        })
      : [],
  ])
  return {
    delivery: delivery
      ? {
          requests: Number(delivery._sum.requests ?? 0),
          bytes: Number(delivery._sum.bytes ?? 0),
          savedBytes: Number(delivery._sum.savedBytes ?? 0),
          streamStarts: Number(delivery._sum.streamStarts ?? 0),
        }
      : null,
    trashRequested: trashed.map(row => ({ space: row.space, count: Number(row._sum.trashed ?? 0) })).filter(row => row.count > 0),
    expiredLinks: expired.map(row => ({ space: row.space, count: Number(row._sum.requests ?? 0) })).filter(row => row.count > EXPIRED_LINKS_THRESHOLD),
  }
}
