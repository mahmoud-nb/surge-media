import { statsReportSchema } from '#shared/schemas/analytics'
import { readStatsReportState, writeStatsReport } from '../../../lib/analytics/report'

/**
 * PUT /api/admin/account/stats-report — { enabled, locale } : abonne le compte connecté au rapport mensuel des
 * statistiques, change sa langue ou le désabonne. Abonnement refusé (409 MAIL_NOT_CONFIGURED) si rien ne peut partir ;
 * le désabonnement est toujours possible.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const input = await readValidatedBody(event, body => statsReportSchema.parse(body))
  if (input.enabled && !(await readStatsReportState(user.id)).available) {
    throw createError({ statusCode: 409, statusMessage: 'Conflict', data: { code: 'MAIL_NOT_CONFIGURED' } })
  }
  await writeStatsReport(user.id, input)
  return readStatsReportState(user.id)
})
