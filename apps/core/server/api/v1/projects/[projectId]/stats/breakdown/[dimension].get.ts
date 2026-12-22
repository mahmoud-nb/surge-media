import { apiStatsQuerySchema } from '#shared/schemas/api-stats'
import { isAnalyticsDimension } from '#shared/utils/analytics'
import { readApiBreakdown, requireApiStats } from '../../../../../../lib/analytics/api-read'
import { defineApiHandler, parseApiQuery } from '../../../../../../lib/api/context'
import { apiProblem } from '../../../../../../lib/api/problem'

defineRouteMeta({
  openAPI: {
    'operationId': 'getStatsBreakdown',
    'tags': ['stats'],
    'summary': 'Répartition de la diffusion',
    'description': 'Requêtes servies (et octets pour les formats et les cibles) du projet sur la période, réparties selon une dimension : format, cible, préréglage, site d\'origine (domaine seulement), pays (code ISO, si l\'installation a une base GeoIP locale), code de refus, robot ou famille de client. 20 premières valeurs, le reste dans `(other)`.',
    'x-scopes': ['stats:read'],
    'x-credentials': ['secret', 'personal'],
    'x-query': 'StatsQuery',
    'x-errors': ['CREDENTIAL_NOT_ALLOWED', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE', 'NOT_FOUND'],
    'responses': { 200: { $ref: '#/components/responses/StatsBreakdown' } },
    'x-i18n': {
      en: {
        summary: 'Delivery breakdown',
        description: 'Requests served (and bytes for formats and targets) of the project over the period, broken down by one dimension: format, target, preset, referring site (domain only), country (ISO code, when the installation has a local GeoIP database), refusal code, robot or client family. First 20 values, the rest in `(other)`.',
      },
    },
  },
})

/**
 * GET /api/v1/projects/:projectId/stats/breakdown/:dimension?period — répartition d'une dimension (stats:read ; clé
 * secrète ou jeton personnel). Dimension inconnue : 404 NOT_FOUND. → { dimension, values[], total }
 */
export default defineApiHandler(async (event, principal) => {
  const { project } = await requireApiStats(event, principal)
  const dimension = getRouterParam(event, 'dimension')
  if (!isAnalyticsDimension(dimension)) throw apiProblem('NOT_FOUND', 'Unknown dimension: use format, target, preset, referrer, country, error, robot or client.')
  const { period } = parseApiQuery(event, apiStatsQuerySchema)
  return readApiBreakdown(project.id, period, dimension)
})
