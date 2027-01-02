/**
 * GET /api/auth/sso/link — état du SSO pour le compte connecté (« Mon compte », dialogue de confirmation) :
 * 200 { active, name, identity, canUnlink, confirm: { password, sso, done } }. `identity` : adresse connue du fournisseur,
 * qui peut différer de celle du compte ; `confirm` : façons de confirmer une action sensible, et `done` si une
 * confirmation récente suffit déjà (retour d'une fenêtre dont le message s'est perdu).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { settings, unavailable } = await ssoContext(event)
  const active = unavailable === null
  const identity = settings ? await findSsoIdentity(user.id, settings.issuer) : null
  const password = user.passwordHash !== null && await passwordLoginAllowed(event, user)
  return {
    active,
    name: active ? settings!.name : null,
    identity: identity && { email: identity.email, createdAt: identity.createdAt, lastLoginAt: identity.lastLoginAt },
    canUnlink: identity !== null && password,
    confirm: { password, sso: active && identity !== null, done: await recentlyConfirmed(event, user) },
  }
})
