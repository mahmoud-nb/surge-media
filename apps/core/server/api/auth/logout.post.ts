/**
 * POST /api/auth/logout — ferme la session : cookie effacé et session supprimée en base
 * (hook « clear » de server/plugins/auth-session.ts). `providerSession` : elle venait du fournisseur d'identité, dont
 * la propre session reste ouverte ; la page de connexion le rappelle.
 */
export default defineEventHandler(async (event) => {
  const providerSession = await isProviderSession(await getUserSession(event))
  await clearUserSession(event)
  return { loggedOut: true, providerSession }
})
