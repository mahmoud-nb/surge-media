import { statsRecentQuerySchema } from '#shared/schemas/analytics'
import { readRecentRequests } from '../../../lib/analytics/read'

/**
 * GET /api/admin/stats/recent?ids=a,b — requêtes servies (304 compris) de chaque média ces 30 derniers jours, pour
 * prévenir avant la corbeille ou la purge. Médias invisibles pour le compte ignorés (100 au plus).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { ids } = await getValidatedQuery(event, value => statsRecentQuerySchema.parse(value))
  const prisma = await usePrisma()
  const media = await prisma.media.findMany({ where: { id: { in: ids } }, select: { id: true, projectId: true } })
  const readable: string[] = []
  const cache = new Map<string | null, boolean>()
  for (const item of media) {
    if (!cache.has(item.projectId)) {
      const access = await resolveSpaceAccess(user, spaceFor(item.projectId))
      cache.set(item.projectId, Boolean(access && hasScope(access.scopes, 'media:read')))
    }
    if (cache.get(item.projectId)) readable.push(item.id)
  }
  const counts = await readRecentRequests(readable)
  const items = Object.fromEntries(readable.map(id => [id, counts.get(id) ?? 0]))
  return { total: Object.values(items).reduce((sum, count) => sum + count, 0), items }
})
