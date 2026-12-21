import { hourStart } from '#shared/utils/analytics'
import { readMediaStats } from '../../../../lib/analytics/read'

/**
 * GET /api/admin/media/:id/stats — bloc « Diffusion » de la fiche (`media:read`) : 30 derniers jours par jour,
 * totaux, dernière diffusion (heure UTC, null si jamais servi ou statistiques effacées).
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const prisma = await usePrisma()
  const { media } = await requireMediaAccess(event, () => prisma.media.findUnique({ where: { id }, select: { id: true, projectId: true, lastServedHour: true } }), 'media:read')
  return { ...await readMediaStats(media.id), lastServedAt: media.lastServedHour ? new Date(hourStart(media.lastServedHour)).toISOString() : null }
})
