import { updateUserSchema } from '#shared/schemas/users'
import { invalidateUserCredentials } from '../../../lib/access/credentials'
import { membershipNormalization } from '../../../lib/projects/service'

/**
 * PATCH /api/admin/users/:id — { name?, role?, isActive?, emergencyLogin? }.
 * 403 SELF_ACTION (son propre rôle ou sa désactivation) · 409 LAST_ADMIN · 409 SSO_ROLE_MANAGED (rôle donné par le
 * fournisseur d'identité) · 409 SSO_EMERGENCY_LAST (dernier compte de secours) · 403 REAUTH_REQUIRED (rôle, statut ou
 * compte de secours changé : mode sudo ; le nom seul n'en demande pas).
 * Désactiver un compte ferme immédiatement toutes ses sessions ; un changement de rôle
 * s'applique à la requête suivante (le rôle est relu en base à chaque vérification) et ramène
 * ses adhésions aux projets dans les bornes du nouveau rôle (même transaction).
 * Changements de rôle, de statut et de compte de secours inscrits au journal d'audit.
 */
export default defineEventHandler(async (event) => {
  const actor = await requireAuth(event, 'users:manage')
  const target = await findUserOr404(getRouterParam(event, 'id') ?? '')
  const input = await readValidatedBody(event, body => updateUserSchema.parse(body))

  await assertUserChangeAllowed(actor, target, { role: input.role, isActive: input.isActive })
  const roleChanged = input.role !== undefined && input.role !== target.role
  const statusChanged = input.isActive !== undefined && input.isActive !== target.isActive
  const emergencyChanged = input.emergencyLogin !== undefined && input.emergencyLogin !== target.emergencyLogin
  if (roleChanged && await roleManagedBySso(event, target.id)) throw ssoError(409, 'SSO_ROLE_MANAGED')
  await assertEmergencyAccessKept(event, target, { role: input.role, isActive: input.isActive, emergencyLogin: input.emergencyLogin })
  if (roleChanged || statusChanged || emergencyChanged) await requireRecentPassword(event)

  const prisma = await usePrisma()
  const [user] = await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: input, include: USER_SUMMARY_INCLUDE }),
    // Désactivation : sessions fermées et appareils de confiance oubliés.
    ...(input.isActive === false
      ? [prisma.session.deleteMany({ where: { userId: target.id } }), prisma.trustedDevice.deleteMany({ where: { userId: target.id } })]
      : []),
    // Nouveau rôle : adhésions ramenées entre son plancher et son plafond (ex. gestionnaire → propriétaire).
    ...(roleChanged ? membershipNormalization(prisma, target.id, input.role!) : []),
  ])

  // Rôle ou statut changé : les jetons personnels du compte sont relus à la requête suivante.
  invalidateUserCredentials(target.id)

  const changes: Record<string, { from: unknown, to: unknown }> = {}
  if (roleChanged) changes.role = { from: target.role, to: input.role }
  if (statusChanged) changes.isActive = { from: target.isActive, to: input.isActive }
  if (emergencyChanged) changes.emergencyLogin = { from: target.emergencyLogin, to: input.emergencyLogin }
  if (Object.keys(changes).length) {
    await recordAudit(event, { action: 'user.updated', targetType: 'user', targetId: target.id, data: { label: target.email, changes } })
  }

  return { user: toUserSummary(user) }
})
