/**
 * DELETE /api/auth/sso/link — délie le compte connecté de son identité chez le fournisseur (mode sudo). Les sessions
 * ouvertes restent. 200 { linked: false } · 403 REAUTH_REQUIRED · 409 SSO_NOT_LINKED · 409 SSO_ONLY_METHOD (sans mot de
 * passe utilisable, ce serait perdre l'accès).
 */
export default defineEventHandler(async (event) => {
  const user = await requireRecentPassword(event)
  const prisma = await usePrisma()
  if (await prisma.userIdentity.count({ where: { userId: user.id } }) === 0) throw ssoError(409, 'SSO_NOT_LINKED')
  if (user.passwordHash === null || !await passwordLoginAllowed(event, user)) throw ssoError(409, 'SSO_ONLY_METHOD')
  await unlinkSsoIdentities(user.id, { sessions: false })
  await recordAudit(event, { action: 'user.sso_unlinked', targetType: 'user', targetId: user.id, data: { label: user.email, by: 'self' } })
  return { linked: false }
})
