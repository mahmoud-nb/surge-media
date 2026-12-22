import { statsExportQuerySchema } from '#shared/schemas/analytics'
import { buildStatsExport, exportFileName } from '../../../lib/analytics/export'
import { resolveStatsScope, useStatsRange } from '../../../lib/analytics/read'

/**
 * GET /api/admin/stats/export.csv?space=&period=&content=series|media|breakdowns&sort=&lang=fr|en — statistiques d'un
 * espace pour un tableur (mêmes droits et mêmes chiffres que la page Statistiques). 5 000 médias au plus.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { space, period, content, sort, lang } = await getValidatedQuery(event, value => statsExportQuerySchema.parse(value))
  const scope = await resolveStatsScope(user, space)
  const csv = await buildStatsExport(scope, useStatsRange(period), { content, sort, locale: lang })
  setResponseHeaders(event, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${exportFileName(space, content, period)}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  return csv
})
