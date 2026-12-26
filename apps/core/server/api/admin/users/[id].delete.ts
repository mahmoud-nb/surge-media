import { invalidateUserCredentials } from '../../../lib/access/credentials'

/**
 * DELETE /api/admin/users/:id — suppression définitive (sessions, liens et jetons personnels
 * supprimés en cascade ; les médias, projets et clés créés par le compte sont conservés, sans
 * auteur). Mode sudo. 403 SELF_ACTION · 403 REAUTH_REQUIRED · 409 LAST_ADMIN ·
 * 409 SSO_EMERGENCY_LAST (dernier compte de secours). Préférer la désactivation pour garder l'historique.
 */
export default defineEventHandler(async (event) => {
  const actor = await requireAuth(event, 'users:manage')
  const target = await findUserOr404(getRouterParam(event, 'id') ?? '')

  await assertUserChangeAllowed(actor, target, { delete: true })
  await assertEmergencyAccessKept(event, target, { delete: true })
  await requireRecentPassword(event)

  const prisma = await usePrisma()
  await prisma.user.delete({ where: { id: target.id } })
  invalidateUserCredentials(target.id)
  await recordAudit(event, { action: 'user.deleted', targetType: 'user', targetId: target.id, data: { label: target.email, role: target.role } })
  setResponseStatus(event, 204)
  return null
})
