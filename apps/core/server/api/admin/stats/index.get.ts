import { statsQuerySchema } from '#shared/schemas/analytics'
import { readStatsSeries, resolveStatsScope, useStatsRange } from '../../../lib/analytics/read'
import { analyticsFlushStatus } from '../../../lib/analytics/service'

/**
 * GET /api/admin/stats?space=all|library|<projet>&period=24h|7d|30d|90d|12m — série (par heure UTC, jour ou mois du
 * fuseau des statistiques) et totaux. `media:read` de l'espace ; 404 si l'espace est invisible. Statistiques à une
 * minute près (`lastFlushAt` : dernier vidage de ce processus).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { space, period } = await getValidatedQuery(event, value => statsQuerySchema.parse(value))
  const scope = await resolveStatsScope(user, space)
  const range = useStatsRange(period)
  const { series, totals } = await readStatsSeries(scope, range)
  return { space, period, interval: range.interval, timeZone: range.timeZone, series, totals, lastFlushAt: analyticsFlushStatus().at }
})
