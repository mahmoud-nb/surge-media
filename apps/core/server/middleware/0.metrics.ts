import { useHttpErrorCounter } from '../lib/alerts/http'
import { requestArea } from '../lib/metrics/format'
import { recordHttpRequest, useMetrics } from '../lib/metrics/registry'

/**
 * Requêtes comptées à la fermeture de la réponse : statut pour l'alerte `http.errors` (server/lib/alerts/http.ts) ; zone,
 * statut et durée pour `GET /metrics` (architecture-analytics § 8, AN-2), seulement avec NUXT_METRICS_TOKEN. `/metrics`
 * n'est pas compté ; la sonde `/api/health` ne l'est pas pour l'alerte (elle répond 503 à chaque passage d'une panne).
 */
const errors = useHttpErrorCounter()

export default defineEventHandler((event) => {
  const path = event.path.split('?')[0]!
  if (path === '/metrics') return
  const started = performance.now()
  const metrics = useMetrics() !== null
  event.node.res.once('close', () => {
    if (path !== '/api/health') errors.record(event.node.res.statusCode)
    if (!metrics) return
    recordHttpRequest(requestArea(path), event.node.res.statusCode, (performance.now() - started) / 1000)
  })
})
