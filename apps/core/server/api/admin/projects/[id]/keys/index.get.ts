import { readRecentCalls } from '../../../../../lib/analytics/api-usage'
import { apiBaseUrl } from '../../../../../lib/api/problem'
import { listProjectKeys } from '../../../../../lib/credentials/service'

/**
 * GET /api/admin/projects/:id/keys — clés d'API du projet (publiques et secrètes, tous
 * environnements, révoquées et expirées comprises) ; portée project:credentials.
 * Aucune empreinte n'est renvoyée ; la valeur complète seulement pour les clés publiques.
 * `apiBaseUrl` : adresse absolue de l'API v1 (NUXT_SITE_URL, sinon l'origine de la requête).
 * `recentCalls` : appels des 7 derniers jours (jetons délégués émis compris), null sans statistiques (AN-2).
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const keys = await listProjectKeys(access.project!.id)
  const calls = await readRecentCalls(keys.map(key => ({ type: key.type, id: key.id })))
  return { keys: keys.map(key => ({ ...key, recentCalls: calls ? calls.get(key.id) ?? 0 : null })), apiBaseUrl: apiBaseUrl(event) }
})
