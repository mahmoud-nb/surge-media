import { requestArea } from '../lib/metrics/format'
import { recordHttpRequest, useMetrics } from '../lib/metrics/registry'

/**
 * Requêtes comptées pour `GET /metrics` (architecture-analytics § 8, AN-2) : zone, statut et durée, à la fermeture
 * de la réponse. Sans NUXT_METRICS_TOKEN, rien n'est installé. `/metrics` lui-même n'est pas compté.
 */
export default defineEventHandler((event) => {
  if (!useMetrics()) return
  const path = event.path.split('?')[0]!
  if (path === '/metrics') return
  const started = performance.now()
  event.node.res.once('close', () => {
    recordHttpRequest(requestArea(path), event.node.res.statusCode, (performance.now() - started) / 1000)
  })
})
