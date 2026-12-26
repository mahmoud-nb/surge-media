/**
 * POST /api/admin/sso/test — essaie les réglages enregistrés, même désactivés (`settings:manage`, mode sudo) :
 * 200 { url }, l'adresse du fournisseur à ouvrir. Au retour sur les réglages (`?sso=tested`), GET /api/admin/sso montre
 * les revendications reçues et ce que donnerait une connexion ; aucune session n'est ouverte, aucun compte n'est créé.
 * 403 REAUTH_REQUIRED · 409 SSO_UNAVAILABLE · 502 SSO_PROVIDER_UNREACHABLE (`reason`, `detail`).
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  const user = await requireRecentPassword(event)
  return { url: await startSsoFlow(event, 'test', { userId: user.id }) }
})
