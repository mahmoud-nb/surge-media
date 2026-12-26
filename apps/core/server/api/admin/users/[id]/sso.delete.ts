/**
 * DELETE /api/admin/users/:id/sso — un administrateur délie un compte de son identité chez le fournisseur : personne
 * partie, adresse réattribuée, compte recréé dans l'annuaire ou identifiant client changé (Entra ID donne alors un autre
 * identifiant à chacun). Les sessions ouvertes par cette identité sont fermées. Mode sudo. Pour son propre compte :
 * « Mon compte ». 200 { linked: false } · 403 SELF_ACTION · 403 REAUTH_REQUIRED · 404 · 409 SSO_NOT_LINKED.
 */
export default defineEventHandler(async (event) => {
  const actor = await requireAuth(event, 'users:manage')
  const target = await findUserOr404(getRouterParam(event, 'id') ?? '')
  if (target.id === actor.id) throw userError(403, 'SELF_ACTION')
  await requireRecentPassword(event)
  if (await unlinkSsoIdentities(target.id, { sessions: true }) === 0) throw ssoError(409, 'SSO_NOT_LINKED')
  await recordAudit(event, { action: 'user.sso_unlinked', targetType: 'user', targetId: target.id, data: { label: target.email, by: 'admin' } })
  return { linked: false }
})
