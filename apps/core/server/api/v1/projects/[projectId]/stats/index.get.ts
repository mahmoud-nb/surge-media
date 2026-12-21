import { apiStatsQuerySchema } from '#shared/schemas/api-stats'
import { readApiStats, requireApiStats } from '../../../../../lib/analytics/api-read'
import { defineApiHandler, parseApiQuery } from '../../../../../lib/api/context'

defineRouteMeta({
  openAPI: {
    'operationId': 'getProjectStats',
    'tags': ['stats'],
    'summary': 'Statistiques de diffusion',
    'description': 'Série et totaux de la diffusion des médias du projet sur une période : requêtes servies, revalidations, octets envoyés et évités, lectures en streaming, robots, refus. Mêmes compteurs que l\'administration, à une minute près ; aucune donnée personnelle (ni adresse IP, ni chemin, ni cookie). 404 `NOT_FOUND` quand l\'installation ne compte pas les statistiques.',
    'x-scopes': ['stats:read'],
    'x-credentials': ['secret', 'personal'],
    'x-query': 'StatsQuery',
    'x-errors': ['CREDENTIAL_NOT_ALLOWED', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE', 'NOT_FOUND'],
    'responses': { 200: { $ref: '#/components/responses/Stats' } },
    'x-i18n': {
      en: {
        summary: 'Delivery statistics',
        description: 'Series and totals of the delivery of the project media over a period: requests served, revalidations, bytes sent and saved, streaming playbacks, robots, refusals. Same counters as the administration, up to a minute late; no personal data (no IP address, path or cookie). 404 `NOT_FOUND` when the installation does not count statistics.',
      },
    },
  },
})

/**
 * GET /api/v1/projects/:projectId/stats?period=24h|7d|30d|90d|12m — série et totaux du projet (stats:read ; clé
 * secrète ou jeton personnel). → { period, interval, timeZone, totals, series[] }
 */
export default defineApiHandler(async (event, principal) => {
  const { project } = await requireApiStats(event, principal)
  const { period } = parseApiQuery(event, apiStatsQuerySchema)
  return readApiStats(project.id, period)
})
