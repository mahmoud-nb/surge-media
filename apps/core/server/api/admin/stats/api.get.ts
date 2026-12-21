import { apiUsageQuerySchema } from '#shared/schemas/analytics'
import { hasPermission } from '#shared/utils/permissions'
import { readApiUsage } from '../../../lib/analytics/api-usage'
import { analyticsFlushStatus, useAnalytics } from '../../../lib/analytics/service'

/**
 * GET /api/admin/stats/api?credential=<id>&period=24h|7d|30d|90d — utilisation de l'API par une clé de projet
 * (`project:credentials` du projet) ou par un de ses jetons personnels (son propriétaire seulement) : série, routes,
 * statuts, latence ; appels des jetons délégués émis compris. 404 si l'identifiant est invisible ou si l'installation
 * ne compte pas les statistiques.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { credential, period } = await getValidatedQuery(event, value => apiUsageQuerySchema.parse(value))
  if (!useAnalytics()) throw createError({ statusCode: 404, statusMessage: 'Statistics disabled' })
  const prisma = await usePrisma()
  const token = await prisma.accessToken.findUnique({ where: { id: credential }, select: { id: true, type: true, projectId: true, userId: true } })
  if (!token) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  if (token.type === 'PERSONAL') {
    if (token.userId !== user.id || !hasPermission(user.role, 'tokens:personal')) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }
  else {
    if (!token.projectId) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    await requireSpaceAccess(event, spaceFor(token.projectId), 'project:credentials')
  }
  const report = await readApiUsage({ type: token.type, id: token.id }, period)
  return { credential: token.id, ...report, lastFlushAt: analyticsFlushStatus().at }
})
