/**
 * POST /api/auth/sso/link — relie le compte connecté à son identité chez le fournisseur : 200 { url }, l'adresse à
 * ouvrir ; le retour se fait sur « Mon compte » (`?sso=linked`). Mode sudo, et requête POST de la même origine : une
 * simple adresse permettrait à un site malveillant de relier l'identité d'un attaquant.
 * 403 REAUTH_REQUIRED · 409 SSO_ALREADY_LINKED · 409 SSO_UNAVAILABLE · 502 SSO_PROVIDER_UNREACHABLE.
 */
export default defineEventHandler(async (event) => {
  const user = await requireRecentPassword(event)
  const { settings } = await ssoContext(event)
  if (settings && await findSsoIdentity(user.id, settings.issuer)) throw ssoError(409, 'SSO_ALREADY_LINKED')
  return { url: await startSsoFlow(event, 'link', { userId: user.id }) }
})
