import { hostname } from 'node:os'
import { log } from '../lib/log'
import { startTracing } from '../lib/tracing'
import { traceRequests } from '../lib/tracing/http'
import { displayedUrl, resolveTracingSettings } from '../lib/tracing/settings'
import { isWorkerRole } from '../lib/video-processing/settings'
import { useWorkerId } from '../lib/video-processing/worker-id'
import { SURGE_MEDIA_VERSION } from '../utils/version'

/**
 * Traces OpenTelemetry (.claude/architecture-supervision.md § 4), coupées par défaut : sans NUXT_TRACING_ENABLED, rien
 * n'est installé et les requêtes ne paient rien. Après `0.logging.ts` (avertissements au bon format), avant la première
 * requête à la base. Dernier envoi : `tracing-flush.ts`, après l'arrêt des tâches vidéo et des webhooks.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return
  const identity = { version: SURGE_MEDIA_VERSION, role: isWorkerRole() ? 'worker' : 'web', host: hostname(), instance: useWorkerId() }
  const resolution = resolveTracingSettings(useRuntimeConfig().tracing as Record<string, unknown> | undefined, process.env, identity, log.warn)
  startTracing(resolution, SURGE_MEDIA_VERSION, log.warn)
  const { settings } = resolution
  if (!settings) return
  const { h3App } = nitroApp
  h3App.handler = traceRequests(h3App.handler, settings) as typeof h3App.handler
  log.info('tracing.started', { endpoint: displayedUrl(settings.url), ratio: settings.ratio, deliveryRatio: settings.deliveryRatio })
})
