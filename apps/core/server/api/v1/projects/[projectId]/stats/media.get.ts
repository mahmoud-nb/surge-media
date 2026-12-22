import { apiStatsMediaQuerySchema } from '#shared/schemas/api-stats'
import { readApiTopMedia, requireApiStats } from '../../../../../lib/analytics/api-read'
import { defineApiHandler, parseApiQuery } from '../../../../../lib/api/context'

defineRouteMeta({
  openAPI: {
    'operationId': 'listMostServedMedia',
    'tags': ['stats'],
    'summary': 'Médias les plus servis',
    'description': 'Médias du projet classés par requêtes servies, octets envoyés, vues ou lectures (signal des composants) sur la période, en pages (`nextCursor`), jusqu\'au rang 1 000. Le classement est recalculé à chaque page : un média peut changer de rang entre deux pages. Un média supprimé depuis garde ses compteurs ; relisez les médias par `GET …/media/{mediaId}`.',
    'x-scopes': ['stats:read'],
    'x-credentials': ['secret', 'personal'],
    'x-query': 'StatsMediaQuery',
    'x-errors': ['CREDENTIAL_NOT_ALLOWED', 'INVALID_CURSOR', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE', 'NOT_FOUND'],
    'responses': { 200: { $ref: '#/components/responses/StatsMediaList' } },
    'x-i18n': {
      en: {
        summary: 'Most served media',
        description: 'Media items of the project ranked by requests served, bytes sent, views or playbacks (component signal) over the period, in pages (`nextCursor`), down to rank 1,000. The ranking is computed again for each page: a media item may change rank between two pages. A media item deleted since keeps its counters; read media items with `GET …/media/{mediaId}`.',
      },
    },
  },
})

/**
 * GET /api/v1/projects/:projectId/stats/media?period&sort=requests|bytes|views|plays&limit&cursor — médias les plus servis
 * (stats:read ; clé secrète ou jeton personnel). → { items: { mediaId, …compteurs }[], nextCursor }
 */
export default defineApiHandler(async (event, principal) => {
  const { project } = await requireApiStats(event, principal)
  const query = parseApiQuery(event, apiStatsMediaQuerySchema)
  return readApiTopMedia(project.id, query)
})
