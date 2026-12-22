import { statsQuerySchema } from '#shared/schemas/analytics'
import { isAnalyticsDimension } from '#shared/utils/analytics'
import { readBreakdown, resolveStatsScope, useStatsRange } from '../../../../lib/analytics/read'

/**
 * GET /api/admin/stats/breakdown/:dimension?space=&period= — répartition (format, target, preset, referrer, country,
 * error, robot, client) : 20 premières valeurs, puis « (autres) ». Sur 24 h : hier et aujourd'hui (les répartitions sont
 * gardées par jour).
 */
export default defineEventHandler(async (event) => {
  const dimension = getRouterParam(event, 'dimension')
  if (!isAnalyticsDimension(dimension)) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  const user = await requireAuth(event)
  const { space, period } = await getValidatedQuery(event, value => statsQuerySchema.parse(value))
  const scope = await resolveStatsScope(user, space)
  return { dimension, ...await readBreakdown(scope, useStatsRange(period), dimension) }
})
