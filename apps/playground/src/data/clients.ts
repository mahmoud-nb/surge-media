import { createSurgeClient, SurgeApiError, type SurgeClient, type TokenResult } from '@surge-media/client'
import { config, configured } from '../config'

/**
 * Clients du playground (PG3) : la clé publique pour l'affichage des médias publics (le cas d'un site ordinaire,
 * sans serveur), les jetons délégués du serveur de jetons pour les médias privés et l'envoi.
 */
export type TokenPurpose = 'read' | 'upload' | 'manage'
/** Navigateur, sélecteur et champ : envoi et actions sur les dossiers en local ; lecture seule en ligne. */
export const browsePurpose: TokenPurpose = config.mode === 'local' ? 'manage' : 'read'
export type CredentialChoice = 'publishable' | 'delegated' | 'auto'

/**
 * Jeton délégué émis par `POST /api/token` (serveur Vite en local, server/index.ts en production). Les refus du
 * serveur de jetons deviennent des `SurgeApiError` (message traduit par le client, `retryAfter` du débit) ; la démo
 * injoignable (remise à zéro : 502, 503, 504 ou réseau) devient `NETWORK_ERROR`, que le catalogue réessaie.
 */
export async function fetchToken(purpose: TokenPurpose): Promise<TokenResult> {
  let response: Response
  try {
    response = await fetch('/api/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ purpose }),
    })
  }
  catch (cause) {
    throw new SurgeApiError({ status: 0, code: 'NETWORK_ERROR', cause })
  }
  if (response.ok) return response.json() as Promise<TokenResult>
  throw await tokenError(response)
}

/** Erreur d'une réponse refusée du serveur de jetons (`{ error, retryAfter? }`). */
export async function tokenError(response: Response): Promise<SurgeApiError> {
  const body = await response.json().catch(() => null) as { error?: unknown, retryAfter?: unknown } | null
  const retryAfter = Number(response.headers.get('retry-after') ?? body?.retryAfter)
  const code = [502, 503, 504].includes(response.status) && body?.error !== 'NOT_CONFIGURED'
    ? 'NETWORK_ERROR'
    : typeof body?.error === 'string' ? body.error : 'UNKNOWN'
  return new SurgeApiError({
    status: response.status,
    code,
    detail: `Delegated token: HTTP ${response.status}`,
    retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  })
}

export const publicClient: SurgeClient | null = configured && config.publishableKey
  ? createSurgeClient({ baseUrl: config.baseUrl, projectId: config.projectId, publishableKey: config.publishableKey })
  : null

export const delegatedClient: SurgeClient | null = configured
  ? createSurgeClient({ baseUrl: config.baseUrl, projectId: config.projectId, getToken: () => fetchToken('read') })
  : null

/** Client d'un identifiant ; `auto` : la clé publique si elle est configurée, sinon les jetons délégués. */
export function clientFor(choice: CredentialChoice): SurgeClient | null {
  if (choice === 'publishable') return publicClient
  if (choice === 'delegated') return delegatedClient
  return publicClient ?? delegatedClient
}
