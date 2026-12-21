import { hourStart } from '#shared/utils/analytics'
import { apiPeriodLabel, requireApiStats } from '../../../../../../lib/analytics/api-read'
import { readMediaStats } from '../../../../../../lib/analytics/read'
import { defineApiHandler } from '../../../../../../lib/api/context'
import { apiProblem } from '../../../../../../lib/api/problem'

defineRouteMeta({
  openAPI: {
    'operationId': 'getMediaStats',
    'tags': ['stats'],
    'summary': 'Statistiques d\'un média',
    'description': 'Diffusion d\'un média actif du projet ces 30 derniers jours, par jour du fuseau des statistiques, et sa dernière diffusion à l\'heure près. Un média déplacé d\'un projet à l\'autre garde son historique.',
    'x-scopes': ['stats:read'],
    'x-credentials': ['secret', 'personal'],
    'x-errors': ['CREDENTIAL_NOT_ALLOWED', 'MEDIA_NOT_FOUND', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE', 'NOT_FOUND'],
    'responses': { 200: { $ref: '#/components/responses/MediaStats' } },
    'x-i18n': {
      en: {
        summary: 'Media item statistics',
        description: 'Delivery of an active media item of the project over the last 30 days, per day of the statistics time zone, and its last delivery to the hour. A media item moved from one project to another keeps its history.',
      },
    },
  },
})

/**
 * GET /api/v1/projects/:projectId/media/:mediaId/stats — 30 derniers jours d'un média actif du projet (stats:read ;
 * clé secrète ou jeton personnel). 404 MEDIA_NOT_FOUND. → { mediaId, timeZone, totals, series[], lastServedAt }
 */
export default defineApiHandler(async (event, principal) => {
  const { project } = await requireApiStats(event, principal)
  const prisma = await usePrisma()
  const media = await prisma.media.findFirst({
    where: { id: getRouterParam(event, 'mediaId') ?? '', projectId: project.id, deletedAt: null },
    select: { id: true, lastServedHour: true },
  })
  if (!media) throw apiProblem('MEDIA_NOT_FOUND')
  const { timeZone, series, totals } = await readMediaStats(media.id)
  return {
    mediaId: media.id,
    timeZone,
    totals,
    series: series.map(({ key, ...counters }) => ({ period: apiPeriodLabel('day', key), ...counters })),
    lastServedAt: media.lastServedHour === null ? null : new Date(hourStart(media.lastServedHour)).toISOString(),
  }
})
