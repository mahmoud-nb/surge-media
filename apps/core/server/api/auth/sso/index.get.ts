/**
 * GET /api/auth/sso — ce que montre la page de connexion (public) : bouton du fournisseur d'identité, et mot de passe
 * proposé à tous ou réservé aux comptes de secours. 200 { active, name, passwordLogin }.
 */
export default defineEventHandler(async (event) => {
  const { settings, unavailable } = await ssoContext(event)
  if (!settings || unavailable) return { active: false, name: null, passwordLogin: 'all' as const }
  return { active: true, name: settings.name, passwordLogin: settings.passwordLogin }
})
