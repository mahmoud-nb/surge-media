import { stat, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { readDatabaseEnv, sqliteFilePath } from '#shared/database'
import {
  type DiskRole,
  type DiskUsage,
  judgeDisks,
  judgeHttpErrors,
  judgeProbe,
  judgeVideoFailures,
  judgeVideoQueue,
  judgeWebhookBacklog,
  type OperationsAlertCode,
  type OpsVerdict,
  VIDEO_FAILURES_WINDOW_MS,
  WEBHOOK_BACKLOG,
} from '#shared/utils/ops-alerts'
import type { PrismaClient } from '../../generated/prisma/client'
import { readDatabasePressure } from '../database/pressure'
import { probe } from '../deadline'
import { useMediaStorage } from '../storage'
import { useVideoProcessingSettings } from '../video-processing/settings'
import { useHttpErrorCounter } from './http'

/**
 * Lecture des conditions (.claude/architecture-supervision.md § 5.1), une fois par minute. Une lecture qui échoue laisse
 * sa condition de côté (`null`) : ni alerte, ni résolution. Requêtes bornées, sur des index.
 */

/** Une réponse qui tarde davantage est un échec. */
const PROBE_TIMEOUT_MS = 10_000
/** Plafond du comptage des livraisons en attente : au-delà, le nombre exact n'apprend rien. */
const BACKLOG_COUNT_MAX = WEBHOOK_BACKLOG * 10

/** Espace libre des volumes utilisés ; deux dossiers du même volume ne comptent qu'une fois. */
export async function readDisks(paths: readonly { role: DiskRole, path: string }[]): Promise<DiskUsage[]> {
  const volumes = new Map<number, DiskUsage>()
  for (const { role, path } of paths) {
    try {
      const { dev } = await stat(path)
      const known = volumes.get(dev)
      if (known) {
        known.roles.push(role)
        continue
      }
      const { bavail, bsize, blocks } = await statfs(path)
      // Système de fichiers sans taille (réseau, conteneur) : rien à en dire.
      if (blocks > 0) volumes.set(dev, { roles: [role], free: bavail * bsize, total: blocks * bsize })
    }
    catch {
      // Dossier absent ou illisible : la sonde du stockage ou de la base le dit.
    }
  }
  return [...volumes.values()]
}

/** Dossiers écrits par ce serveur. */
function writtenPaths(): { role: DiskRole, path: string }[] {
  const { provider, url } = readDatabaseEnv()
  const storage = useRuntimeConfig().media.storage as { driver?: string, root?: string }
  return [
    ...(storage.driver === 'local' && storage.root ? [{ role: 'storage' as const, path: resolve(storage.root) }] : []),
    ...(provider === 'sqlite' ? [{ role: 'database' as const, path: dirname(resolve(sqliteFilePath(url))) }] : []),
    { role: 'temp' as const, path: tmpdir() },
  ]
}

/** Échecs de suite des deux sondes, gardés par l'évaluation. */
export interface ProbeFailures {
  storage: number
  database: number
}

export type OpsVerdicts = Partial<Record<OperationsAlertCode, OpsVerdict | null>>

export async function databaseAnswers(): Promise<boolean> {
  return probe(async () => (await usePrisma()).$queryRaw`SELECT 1`, PROBE_TIMEOUT_MS)
}

async function readVideo(prisma: PrismaClient, now: number): Promise<OpsVerdicts> {
  if (useVideoProcessingSettings().mode === 'off') return { 'video.stuck': { state: 'ok' }, 'video.failures': { state: 'ok' } }
  const [oldest, running, failed] = await Promise.all([
    // `runAfter` : une tâche reportée après un échec n'attend qu'à partir de sa reprise prévue.
    prisma.mediaJob.findFirst({ where: { status: 'QUEUED' }, orderBy: { runAfter: 'asc' }, select: { runAfter: true } }),
    prisma.mediaJob.count({ where: { status: 'RUNNING' } }),
    prisma.mediaJob.count({ where: { status: 'FAILED', finishedAt: { gte: new Date(now - VIDEO_FAILURES_WINDOW_MS) } } }),
  ])
  const oldestSince = oldest?.runAfter.getTime() ?? null
  const stuck = judgeVideoQueue({ queued: 0, running, oldestSince }, now)
  if (stuck.state === 'firing') stuck.data!.queued = await prisma.mediaJob.count({ where: { status: 'QUEUED' } })
  return { 'video.stuck': stuck, 'video.failures': judgeVideoFailures(failed) }
}

async function readPressure(prisma: PrismaClient, now: number): Promise<OpsVerdict> {
  const report = await readDatabasePressure(prisma, now)
  // Un constat reste affiché 24 h au tableau de bord ; l'alerte, elle, se ferme une demi-heure après le dernier.
  if (!report || report.level !== 'warning' || now - Date.parse(report.at) > 30 * 60_000) return { state: 'ok' }
  return { state: 'firing', data: { busy: report.busy, slow: report.slow, loaded: report.loadedMinutes } }
}

async function readLicense(): Promise<OpsVerdict> {
  const { state, license } = await licenseStatus()
  if (state !== 'expiring' && state !== 'grace' && state !== 'expired') return { state: 'ok' }
  return { state: 'firing', data: { state, expiresAt: license?.expiresAt ?? null, graceEndsAt: license?.graceEndsAt ?? null } }
}

/** Conditions qui ne demandent pas la base. `failures` est mis à jour. */
export async function readLocalConditions(failures: ProbeFailures, now: number): Promise<OpsVerdicts> {
  const [disks, storage] = await Promise.all([
    readDisks(writtenPaths()),
    probe(async () => (await useMediaStorage()).healthcheck(), PROBE_TIMEOUT_MS),
  ])
  failures.storage = storage ? 0 : failures.storage + 1
  return {
    'disk.low': judgeDisks(disks),
    'storage.unreachable': judgeProbe(failures.storage),
    'http.errors': judgeHttpErrors(useHttpErrorCounter().read(now)),
  }
}

/** Conditions lues en base. */
export async function readStoredConditions(prisma: PrismaClient, now: number): Promise<OpsVerdicts> {
  const read = async (codes: readonly OperationsAlertCode[], load: () => Promise<OpsVerdicts>): Promise<OpsVerdicts> =>
    load().catch(() => Object.fromEntries(codes.map(code => [code, null])))
  const parts = await Promise.all([
    read(['database.pressure'], async () => ({ 'database.pressure': await readPressure(prisma, now) })),
    read(['video.stuck', 'video.failures'], () => readVideo(prisma, now)),
    read(['webhooks.backlog'], async () => ({ 'webhooks.backlog': judgeWebhookBacklog(await prisma.webhookDelivery.count({ where: { status: 'QUEUED' }, take: BACKLOG_COUNT_MAX })) })),
    read(['license.expiring'], async () => ({ 'license.expiring': await readLicense() })),
  ])
  return Object.assign({}, ...parts) as OpsVerdicts
}
