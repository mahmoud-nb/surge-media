import { readdirSync } from 'node:fs'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { OPS_ALERT_CODES } from '#shared/utils/ops-alerts'
import { useAlertMonitor } from '../alerts/monitor'
import { useDatabasePressureMonitor } from '../database/pressure'
import { withDeadline } from '../deadline'
import { useMediaProcessing } from '../media/processing'
import { tracingExport } from '../tracing'
import { OPEN_STATUSES } from '../uploads/sessions'
import { createHistogram, histogramSamples, observe, type Histogram, type MetricFamily, type MetricSample } from './format'

/**
 * Métriques Prometheus du processus (architecture-analytics § 8, AN-2) : compteurs en mémoire alimentés par les
 * requêtes et la diffusion, jauges lues au moment de la collecte (base mise en cache). Rien n'est créé ni compté sans
 * NUXT_METRICS_TOKEN : la route `/metrics` répond alors 404 et les requêtes ne paient aucun écouteur.
 */

export type RequestArea = 'delivery' | 'api' | 'admin' | 'other'

interface MetricsState {
  requests: Map<string, number>
  durations: Map<RequestArea, Histogram>
  deliveryBytes: Map<string, number>
  savedBytes: number
  generations: number
  loop: ReturnType<typeof monitorEventLoopDelay>
}

let state: MetricsState | null | undefined

/** Intervalle d'échantillonnage de la boucle d'événements (ms), retiré des délais mesurés. */
const LOOP_RESOLUTION_MS = 20

/** Jeton attendu dans `Authorization: Bearer` ; vide = métriques désactivées. */
export function metricsToken(): string {
  const metrics = useRuntimeConfig().metrics as { token?: unknown } | undefined
  return typeof metrics?.token === 'string' ? metrics.token.trim() : ''
}

export function useMetrics(): MetricsState | null {
  if (state !== undefined) return state
  if (!metricsToken()) {
    state = null
    return state
  }
  const loop = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS })
  loop.enable()
  state = { requests: new Map(), durations: new Map(), deliveryBytes: new Map(), savedBytes: 0, generations: 0, loop }
  return state
}

/** Requête terminée (statut et durée) ; la diffusion n'a pas d'histogramme (fichiers de toutes tailles). */
export function recordHttpRequest(area: RequestArea, status: number, seconds: number): void {
  const metrics = useMetrics()
  if (!metrics) return
  const key = `${area} ${status}`
  metrics.requests.set(key, (metrics.requests.get(key) ?? 0) + 1)
  if (area === 'delivery') return
  let histogram = metrics.durations.get(area)
  if (!histogram) metrics.durations.set(area, histogram = createHistogram())
  observe(histogram, seconds)
}

/** Octets envoyés par la diffusion (tous accès, aperçus de l'administration compris) et bande passante évitée. */
export function recordDeliveryBytes(target: string, bytes: number, saved: number): void {
  const metrics = useMetrics()
  if (!metrics || bytes <= 0) return
  metrics.deliveryBytes.set(target, (metrics.deliveryBytes.get(target) ?? 0) + bytes)
  metrics.savedBytes += saved
}

export function recordVariantGeneration(): void {
  const metrics = useMetrics()
  if (metrics) metrics.generations++
}

// ─── Jauges lues dans la base, mises en cache ─────────────────────────────────

const JOB_STATES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED'] as const
const JOBS_TTL_MS = 15_000
const STORED_TTL_MS = 5 * 60_000
/** Lectures en base d'une collecte : base injoignable, le reste part quand même avant l'abandon de Prometheus (10 s). */
export const SCRAPE_DATABASE_TIMEOUT_MS = 4000

const UPLOADS_TTL_MS = 15_000

let jobsCache: { at: number, value: Record<string, number> } | null = null
let storedCache: { at: number, value: Record<string, number> } | null = null
let uploadsCache: { at: number, value: Record<string, number> } | null = null

async function readJobs(now: number): Promise<Record<string, number>> {
  if (jobsCache && now - jobsCache.at < JOBS_TTL_MS) return jobsCache.value
  const prisma = await usePrisma()
  const rows = await prisma.mediaJob.groupBy({ by: ['status'], _count: { _all: true } })
  const value = Object.fromEntries(JOB_STATES.map(status => [status, 0]))
  for (const row of rows) value[row.status] = row._count._all
  jobsCache = { at: now, value }
  return value
}

async function readStored(now: number): Promise<Record<string, number>> {
  if (storedCache && now - storedCache.at < STORED_TTL_MS) return storedCache.value
  const prisma = await usePrisma()
  const [media, variants, renditions] = await Promise.all([
    prisma.media.aggregate({ _sum: { size: true } }),
    prisma.mediaVariant.aggregate({ _sum: { size: true } }),
    prisma.mediaRendition.aggregate({ _sum: { size: true } }),
  ])
  const value = { original: Number(media._sum.size ?? 0), variant: Number(variants._sum.size ?? 0), rendition: Number(renditions._sum.size ?? 0) }
  storedCache = { at: now, value }
  return value
}

/** Envois reprenables ouverts : nombre par état, et octets déjà rangés (`bytes`). */
async function readUploads(now: number): Promise<Record<string, number>> {
  if (uploadsCache && now - uploadsCache.at < UPLOADS_TTL_MS) return uploadsCache.value
  const prisma = await usePrisma()
  const rows = await prisma.uploadSession.groupBy({ by: ['status'], where: { status: { in: [...OPEN_STATUSES] } }, _count: { _all: true }, _sum: { offset: true } })
  const value: Record<string, number> = { bytes: 0, ...Object.fromEntries(OPEN_STATUSES.map(status => [status, 0])) }
  for (const row of rows) {
    value[row.status] = row._count._all
    value.bytes! += Number(row._sum.offset ?? 0)
  }
  uploadsCache = { at: now, value }
  return value
}

function openFileDescriptors(): number | null {
  if (process.platform !== 'linux') return null
  try {
    return readdirSync('/proc/self/fd').length
  }
  catch {
    return null
  }
}

/** Ce qui ne dépend pas de la base, pour la route et les tests. */
export interface ScrapeInputs {
  version: string
  licenseExpiresAt: string | null
  /** Durée du dernier vidage des statistiques de ce processus (ms), null avant le premier. */
  flushMs: number | null
  now: number
}

/** Familles de métriques du processus ; une jauge de la base absente si la lecture échoue (base indisponible). */
export async function collectMetrics(inputs: ScrapeInputs): Promise<MetricFamily[]> {
  const metrics = useMetrics()
  if (!metrics) return []
  const { now } = inputs
  const families: MetricFamily[] = []
  const add = (name: string, type: MetricFamily['type'], help: string, samples: MetricSample[]) => families.push({ name, type, help, samples })

  add('surgemedia_build_info', 'gauge', 'Version of SurgeMedia and Node.js.', [{ labels: { version: inputs.version, node: process.version }, value: 1 }])
  add('surgemedia_http_requests_total', 'counter', 'HTTP requests answered by this process, by area and status.', [...metrics.requests.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => {
      const [area, status] = key.split(' ')
      return { labels: { area: area!, status: status! }, value }
    }))
  add('surgemedia_http_request_duration_seconds', 'histogram', 'Response time of HTTP requests (delivery excluded), by area.', [...metrics.durations.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([area, histogram]) => histogramSamples(histogram, { area })))
  add('surgemedia_delivery_bytes_total', 'counter', 'Bytes sent by /m/ delivery, by target.', [...metrics.deliveryBytes.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([target, value]) => ({ labels: { target }, value })))
  add('surgemedia_delivery_saved_bytes_total', 'counter', 'Bandwidth saved by image derivatives and video renditions compared with the original.', [{ value: metrics.savedBytes }])
  add('surgemedia_variant_generations_total', 'counter', 'Image derivatives generated by this process.', [{ value: metrics.generations }])

  const processing = useMediaProcessing()
  add('surgemedia_processing_queue', 'gauge', 'Image processing slots in use and requests waiting (bounded queue).', [
    { labels: { state: 'active' }, value: processing.active },
    { labels: { state: 'pending' }, value: processing.pending },
  ])

  const [jobs, stored, uploads] = await Promise.all([readJobs, readStored, readUploads].map(read => withDeadline(() => read(now), SCRAPE_DATABASE_TIMEOUT_MS).catch(() => null)))
  if (jobs) add('surgemedia_video_jobs', 'gauge', 'Video and audio processing jobs in the database, by state (cached 15 s).', JOB_STATES.map(status => ({ labels: { state: status.toLowerCase() }, value: jobs[status] ?? 0 })))
  if (stored) add('surgemedia_media_stored_bytes', 'gauge', 'Bytes stored for originals (trash included), image derivatives and video renditions (cached 5 min).', Object.entries(stored).map(([kind, value]) => ({ labels: { kind }, value })))
  if (uploads) {
    add('surgemedia_upload_sessions', 'gauge', 'Open resumable uploads, by state (cached 15 s).', OPEN_STATUSES.map(status => ({ labels: { state: status.toLowerCase() }, value: uploads[status] ?? 0 })))
    add('surgemedia_upload_pending_bytes', 'gauge', 'Bytes of open resumable uploads held in the staging storage (cached 15 s).', [{ value: uploads.bytes ?? 0 }])
  }

  const pressure = useDatabasePressureMonitor()
  if (pressure) {
    const level = pressure.evaluate()?.level
    add('surgemedia_database_pressure_level', 'gauge', 'SQLite pressure over the last minutes: 0 none, 1 information, 2 warning.', [{ value: level === 'warning' ? 2 : level === 'info' ? 1 : 0 }])
  }
  if (inputs.licenseExpiresAt) {
    const days = (Date.parse(inputs.licenseExpiresAt) - now) / 86_400_000
    add('surgemedia_license_days_remaining', 'gauge', 'Days before the commercial license expires (negative once expired).', [{ value: Math.floor(days * 100) / 100 }])
  }
  if (inputs.flushMs !== null) add('surgemedia_analytics_flush_seconds', 'gauge', 'Duration of the last statistics flush of this process.', [{ value: inputs.flushMs / 1000 }])

  const alerts = useAlertMonitor()?.active()
  if (alerts) add('surgemedia_alert_active', 'gauge', 'Operations alerts open at the last evaluation (every minute), by condition.', OPS_ALERT_CODES.map(code => ({ labels: { code }, value: alerts[code] })))

  const traces = tracingExport()
  if (traces) {
    add('surgemedia_tracing_exported_total', 'counter', 'Trace spans accepted by the OpenTelemetry collector.', [{ value: traces.sent }])
    add('surgemedia_tracing_dropped_total', 'counter', 'Trace spans dropped: queue full, refused by the collector or retries exhausted.', [{ value: traces.dropped }])
  }

  const loop = metrics.loop
  // Le minuteur mesure l'intervalle entier : on retire l'intervalle prévu (Windows ajoute encore ~10 ms de granularité).
  const quantile = (value: number) => Math.max(0, Math.round((value - LOOP_RESOLUTION_MS * 1e6) / 1e3) / 1e6)
  add('nodejs_eventloop_delay_seconds', 'summary', 'Event loop delay beyond the 20 ms sampling interval, since the previous scrape (a blocked SQLite database shows here).', [
    { labels: { quantile: '0.5' }, value: quantile(loop.percentile(50)) },
    { labels: { quantile: '0.99' }, value: quantile(loop.percentile(99)) },
    { labels: { quantile: '1' }, value: quantile(loop.max) },
  ])
  loop.reset()

  const cpu = process.cpuUsage()
  const memory = process.memoryUsage()
  add('process_cpu_user_seconds_total', 'counter', 'User CPU time spent by the process.', [{ value: cpu.user / 1e6 }])
  add('process_cpu_system_seconds_total', 'counter', 'System CPU time spent by the process.', [{ value: cpu.system / 1e6 }])
  add('process_resident_memory_bytes', 'gauge', 'Resident memory of the process.', [{ value: memory.rss }])
  add('nodejs_heap_size_used_bytes', 'gauge', 'Used V8 heap.', [{ value: memory.heapUsed }])
  add('nodejs_heap_size_total_bytes', 'gauge', 'Total V8 heap.', [{ value: memory.heapTotal }])
  add('process_start_time_seconds', 'gauge', 'Start time of the process (seconds since 1970).', [{ value: Math.round((now - process.uptime() * 1000) / 1000) }])
  const fds = openFileDescriptors()
  if (fds !== null) add('process_open_fds', 'gauge', 'Open file descriptors.', [{ value: fds }])
  return families
}
