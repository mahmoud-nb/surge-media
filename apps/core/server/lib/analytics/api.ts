import type { H3Event } from 'h3'
import { API_INSTANCE_SPACE, API_METHODS, API_NO_CREDENTIAL, API_UNROUTED, apiCredentialKey } from '#shared/utils/analytics'
import { useAnalytics } from './service'

/**
 * Appels de l'API v1 (architecture-analytics § 6.2, AN-2) : comptés à la fermeture de la réponse, par espace,
 * identifiant, route et statut, avec leur durée. Aucune donnée de la requête n'est gardée : la route est son gabarit
 * (jamais le chemin reçu), l'espace n'est un projet que si la route l'a atteint (accès vérifié), sinon « instance » ;
 * un identifiant ou un projet inventé ne crée donc jamais de ligne nouvelle.
 */

const API_PREFIX = '/api/v1'

/** Méthode comptée : les méthodes de l'API telles quelles, les autres « OTHER ». */
export function apiMethod(method: string): string {
  const upper = method.toUpperCase()
  return (API_METHODS as readonly string[]).includes(upper) ? upper : 'OTHER'
}

/**
 * Route d'un appel : méthode et gabarit de la route trouvée par le routeur (`/api/v1/projects/:projectId/media` →
 * `GET /projects/{projectId}/media`) ; `GET *` pour un appel refusé avant (authentification, débit) ou arrivé sur la
 * route attrape-tout (chemin inconnu : jamais gardé).
 */
/** Gabarits déjà convertis : les routes déclarées sont en nombre fini (borne de sécurité). */
const templates = new Map<string, string>()
const MAX_TEMPLATES = 500

function apiTemplate(matchedPath: string | undefined): string {
  if (!matchedPath) return API_UNROUTED
  let template = templates.get(matchedPath)
  if (template === undefined) {
    template = matchedPath.includes('**') || (matchedPath !== API_PREFIX && !matchedPath.startsWith(`${API_PREFIX}/`))
      ? API_UNROUTED
      : matchedPath.slice(API_PREFIX.length).replace(/:(\w+)/g, '{$1}') || '/'
    if (templates.size < MAX_TEMPLATES) templates.set(matchedPath, template)
  }
  return template
}

export function apiRouteKey(method: string, matchedPath: string | undefined): string {
  return `${apiMethod(method)} ${apiTemplate(matchedPath)}`
}

/** Clé d'identifiant d'un appel (jeton délégué : son émetteur, type « delegated »). */
export function apiCallerKey(caller: { type: string, credential: { id: string } } | undefined): string {
  return caller ? apiCredentialKey(caller.type, caller.credential.id) : API_NO_CREDENTIAL
}

/** Compte l'appel en cours à la fermeture de sa réponse ; rien quand les statistiques sont coupées. */
export function trackApiCall(event: H3Event, started: number): void {
  const analytics = useAnalytics()
  if (!analytics) return
  event.node.res.once('close', () => {
    const projectId = event.context.apiProjectId
    analytics.collector.apiCall(
      projectId ? `project:${projectId}` : API_INSTANCE_SPACE,
      apiCallerKey(event.context.apiPrincipal ?? event.context.apiCaller),
      apiRouteKey(event.method, (event.context.matchedRoute as { path?: string } | undefined)?.path),
      event.node.res.statusCode,
      performance.now() - started,
    )
  })
}
