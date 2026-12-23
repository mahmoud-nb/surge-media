import { createHash, timingSafeEqual } from 'node:crypto'
import { analyticsFlushStatus } from '../lib/analytics/service'
import { withDeadline } from '../lib/deadline'
import { bearerMatches, formatMetrics } from '../lib/metrics/format'
import { collectMetrics, metricsToken, SCRAPE_DATABASE_TIMEOUT_MS, useMetrics } from '../lib/metrics/registry'
import { SURGE_MEDIA_VERSION } from '../utils/version'

const digest = (value: string) => createHash('sha256').update(value).digest()

/**
 * GET /metrics — métriques Prometheus du processus (texte, exposition 0.0.4 ; architecture-analytics § 8, AN-2).
 * `Authorization: Bearer <NUXT_METRICS_TOKEN>` comparé en temps constant ; 404 sans jeton configuré (route
 * absente), 401 avec un jeton faux ou manquant. Hors de l'API v1 et des statistiques.
 */
export default defineEventHandler(async (event) => {
  const token = metricsToken()
  if (!token || !useMetrics()) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  setResponseHeader(event, 'Cache-Control', 'no-store')
  setResponseHeader(event, 'X-Robots-Tag', 'noindex')
  if (!bearerMatches(getRequestHeader(event, 'authorization'), token, digest, timingSafeEqual)) {
    setResponseHeader(event, 'WWW-Authenticate', 'Bearer realm="metrics"')
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  const license = await withDeadline(() => licenseStatus(event), SCRAPE_DATABASE_TIMEOUT_MS).catch(() => null)
  const families = await collectMetrics({ version: SURGE_MEDIA_VERSION, licenseExpiresAt: license?.license?.expiresAt ?? null, flushMs: analyticsFlushStatus().report?.durationMs ?? null, now: Date.now() })
  setResponseHeader(event, 'Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  return formatMetrics(families)
})
