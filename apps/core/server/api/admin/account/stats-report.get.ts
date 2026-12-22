import { readStatsReportState } from '../../../lib/analytics/report'

/** GET /api/admin/account/stats-report — abonnement du compte connecté au rapport mensuel : { available, enabled, locale }. */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  return readStatsReportState(user.id)
})
