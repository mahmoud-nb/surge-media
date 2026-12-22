import { statsMediaQuerySchema } from '#shared/schemas/analytics'
import { readTopMedia, resolveStatsScope, useStatsRange } from '../../../lib/analytics/read'
import { mediaSummariesByIds } from '../../../lib/media/service'

/**
 * GET /api/admin/stats/media?space=&period=&sort=requests|bytes|views|plays — médias les plus servis (50 au plus). Un média
 * supprimé depuis, ou déplacé vers un espace que le compte ne lit pas, apparaît sans ses détails (`media: null`).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { space, period, sort } = await getValidatedQuery(event, value => statsMediaQuerySchema.parse(value))
  const scope = await resolveStatsScope(user, space)
  const rows = await readTopMedia(scope, useStatsRange(period), sort)
  const summaries = new Map((await mediaSummariesByIds(rows.map(row => row.mediaId), tagViewerFor(user))).map(media => [media.id, media]))
  const visible = (media: { projectId: string | null }) => scope === null || scope.includes(media.projectId ? `project:${media.projectId}` : 'library')
  return {
    items: rows.map(({ mediaId, ...counters }) => {
      const media = summaries.get(mediaId)
      return { mediaId, media: media && visible(media) ? media : null, counters }
    }),
  }
})
