import { analyticsPurgeQuerySchema } from '#shared/schemas/analytics'
import { parseDayIso } from '#shared/utils/analytics'
import { purgeAnalytics } from '../../../lib/analytics/purge'

/**
 * DELETE /api/admin/stats?all=true | ?before=AAAA-MM-JJ — effacement des statistiques (`settings:manage`, mode sudo) :
 * tout, ou ce qui précède ce jour (fuseau des statistiques). Journalisé (`settings.analytics_purged`). Refusée en
 * démo. 200 { deleted } · 403 REAUTH_REQUIRED.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  await requireRecentPassword(event)
  const query = await getValidatedQuery(event, value => analyticsPurgeQuerySchema.parse(value))
  const purge = query.all === 'true' ? { all: true as const } : { all: false as const, beforeDay: parseDayIso(query.before!)! }
  const deleted = await purgeAnalytics(purge)
  await recordAudit(event, { action: 'settings.analytics_purged', data: purge.all ? { all: true, deleted } : { before: query.before, deleted } })
  return { deleted }
})
