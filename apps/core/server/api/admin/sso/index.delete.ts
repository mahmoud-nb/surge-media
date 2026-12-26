import { forgetSsoClient } from '../../../lib/sso/provider'
import { deleteStoredSso } from '../../../lib/sso/settings'

/**
 * DELETE /api/admin/sso — efface les réglages et le secret client (`settings:manage`, mode sudo) : la connexion par mot
 * de passe revient pour tous. Les liens des comptes sont gardés, ils resservent si le même fournisseur est réglé de
 * nouveau. 200 (comme GET) · 403 REAUTH_REQUIRED.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'settings:manage')
  await requireRecentPassword(event)
  if (await deleteStoredSso(await usePrisma())) {
    forgetSsoClient()
    await recordAudit(event, { action: 'settings.updated', data: { section: 'sso', removed: true } })
  }
  return ssoAdminView(event, user)
})
