/**
 * GET /api/auth/mfa — état de la double authentification du compte connecté (page « Mon compte ») :
 * 200 { enabled, enabledAt, recoveryCodesLeft, required (politique), available (clé configurée), passwordLogin } · 401.
 * `passwordLogin` : ce compte peut se connecter par mot de passe, seul cas où le second facteur de SurgeMedia sert.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  return { ...await mfaState(event, user), passwordLogin: user.passwordHash !== null && await passwordLoginAllowed(event, user) }
})
