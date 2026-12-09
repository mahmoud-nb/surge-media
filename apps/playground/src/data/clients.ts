import { createSurgeClient, type SurgeClient, type TokenResult } from '@surge-media/client'
import { config, configured } from '../config'

/**
 * Clients du playground (PG3) : la clé publique pour l'affichage des médias publics (le cas d'un site ordinaire,
 * sans serveur), les jetons délégués du serveur de jetons pour les médias privés et l'envoi.
 */
export type TokenPurpose = 'read' | 'upload'
export type CredentialChoice = 'publishable' | 'delegated' | 'auto'

/** Jeton délégué émis par `POST /api/token` (serveur Vite en local, server/index.ts en production). */
export async function fetchToken(purpose: TokenPurpose): Promise<TokenResult> {
  const response = await fetch('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ purpose }),
  })
  if (!response.ok) throw new Error(`Delegated token: HTTP ${response.status}`)
  return response.json() as Promise<TokenResult>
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
