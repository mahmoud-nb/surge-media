import { ssoSettingsSchema } from '#shared/schemas/sso'
import { isLoopbackUrl } from '#shared/utils/sso'
import { forgetSsoClient } from '../../../lib/sso/provider'
import { changedSsoFields, clearSsoTest, connectionChanged, sealSsoSecret, writeStoredSso } from '../../../lib/sso/settings'

/**
 * PUT /api/admin/sso — réglages complets, `clientSecret` seulement pour le changer (`settings:manage`, mode sudo).
 * Changer d'adresse ou d'identifiant client oublie le secret enregistré : il ne part jamais vers un autre fournisseur.
 *
 * 200 (comme GET) · 400 données invalides · 403 REAUTH_REQUIRED · 403 LICENSE_REQUIRED (activation sans licence ni
 * évaluation) · 409 SSO_UNAVAILABLE (`reason` : site_url, demo, secret_missing) · 409 SSO_ENCRYPTION_KEY_MISSING ·
 * 409 SSO_TEST_REQUIRED (essai réussi exigé avant l'activation, et après un changement de fournisseur : arrêter le SSO,
 * essayer, réactiver) · 422 SSO_ISSUER_INSECURE. Réserver le mot de passe aux comptes de secours : 409
 * SSO_SELF_NOT_LINKED (mon compte n'est pas relié) · 409 SSO_EMERGENCY_REQUIRED (aucun compte de secours utilisable).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'settings:manage')
  await requireRecentPassword(event)
  const { clientSecret, ...input } = await readValidatedBody(event, body => ssoSettingsSchema.parse(body))

  const { settings: previous, secretSource, unavailable, redirectUri } = await ssoContext(event)
  if (unavailable === 'demo') throw ssoError(409, 'SSO_UNAVAILABLE', { reason: 'demo' })
  if (!redirectUri) throw ssoError(409, 'SSO_UNAVAILABLE', { reason: 'site_url' })
  // Le schéma n'admet http:// que vers cet ordinateur ; il faut aussi que SurgeMedia y soit ouvert (essai local).
  if (input.issuer.startsWith('http:') && !isLoopbackUrl(redirectUri)) throw ssoError(422, 'SSO_ISSUER_INSECURE')

  // Secret : NUXT_SSO_CLIENT_SECRET l'emporte, un secret saisi serait ignoré.
  const newSecret = secretSource === 'env' ? undefined : clientSecret
  const sameClient = previous?.issuer === input.issuer && previous.clientId === input.clientId
  let secret = sameClient ? previous.secret : null
  if (newSecret) {
    if (!mfaAvailable(event)) throw ssoError(409, 'SSO_ENCRYPTION_KEY_MISSING')
    secret = sealSsoSecret(newSecret, useRuntimeConfig(event).mfa.encryptionKey)
  }

  // Un essai vaut pour un fournisseur, un client et ses portées ; renouveler le secret d'un SSO en service n'en demande pas.
  const retest = connectionChanged(previous, input) || (newSecret !== undefined && !previous?.enabled)
  const testedAt = retest ? null : previous?.testedAt ?? null
  if (input.enabled) {
    if (!previous?.enabled && !(await ssoLicense(event)).allowed) throw licenseError(403, 'LICENSE_REQUIRED', { feature: 'sso' })
    if (secretSource !== 'env' && !secret) throw ssoError(409, 'SSO_UNAVAILABLE', { reason: 'secret_missing' })
    if (!testedAt) throw ssoError(409, 'SSO_TEST_REQUIRED')
    const restricted = previous?.enabled && previous.passwordLogin === 'emergency'
    if (input.passwordLogin === 'emergency' && !restricted) {
      if (!await findSsoIdentity(user.id, input.issuer)) throw ssoError(409, 'SSO_SELF_NOT_LINKED')
      if (await countEmergencyAccounts(event) === 0) throw ssoError(409, 'SSO_EMERGENCY_REQUIRED')
    }
  }

  const prisma = await usePrisma()
  await writeStoredSso(prisma, { ...input, secret, testedAt })
  if (retest) await clearSsoTest(prisma)
  forgetSsoClient()

  const fields = changedSsoFields(previous, input, newSecret !== undefined)
  if (fields.length) {
    // Champs seulement ; valeurs pour les deux réglages qui ouvrent ou ferment l'accès.
    const changes: Record<string, { from: unknown, to: unknown }> = {}
    if (fields.includes('enabled')) changes.ssoEnabled = { from: previous?.enabled ?? false, to: input.enabled }
    if (fields.includes('passwordLogin')) changes.ssoPasswordLogin = { from: previous?.passwordLogin ?? 'all', to: input.passwordLogin }
    await recordAudit(event, { action: 'settings.updated', data: { section: 'sso', fields, changes } })
  }
  return ssoAdminView(event, user)
})
