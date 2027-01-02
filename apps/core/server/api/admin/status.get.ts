/**
 * GET /api/admin/status — état de l'instance pour les administrateurs.
 * `bootstrapCredentialsSet` : les identifiants d'amorçage sont encore définis dans
 * l'environnement alors qu'ils ne servent plus (à supprimer).
 * `mfa` : clé de chiffrement configurée (`available`), politique, et administrateurs actifs sans double
 * authentification (`adminsWithoutMfa`).
 * `sso` : connexion par le fournisseur activée (`enabled`) et en service (`active`, sinon `unavailable` dit pourquoi),
 * permise par l'évaluation, et jours avant la fin de son secret client (négatif : passé ; null : date non
 * renseignée) ; null si le SSO n'est pas réglé.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'users:manage')
  const { bootstrapAdmin } = useRuntimeConfig(event)
  const prisma = await usePrisma()
  const adminsWithoutMfa = await prisma.user.count({ where: { role: 'ADMIN', isActive: true, passwordHash: { not: null }, mfaSecret: null } })
  const { settings, unavailable, evaluation } = await ssoContext(event)
  return {
    sso: settings && { enabled: settings.enabled, active: unavailable === null, unavailable, evaluation, secretDaysLeft: ssoSecretDaysLeft(settings.secretExpiresAt) },
    bootstrapCredentialsSet: Boolean(bootstrapAdmin.email || bootstrapAdmin.password),
    mfa: { available: mfaAvailable(event), policy: await readMfaPolicy(), adminsWithoutMfa },
  }
})
