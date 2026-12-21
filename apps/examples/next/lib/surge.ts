import { createSurgeClient, type SurgeClient } from '@surge-media/client'

let client: SurgeClient | undefined

/**
 * Client SurgeMedia du serveur (clé publique du projet de test, `.env.local`), créé à la première requête : le build
 * charge les pages sans projet configuré (CI) et `createSurgeClient` exige un `projectId`.
 */
export function surge(): SurgeClient {
  client ??= createSurgeClient({
    baseUrl: process.env.SURGE_BASE_URL ?? 'http://localhost:3000',
    projectId: process.env.SURGE_PROJECT_ID ?? '',
    publishableKey: process.env.SURGE_PUBLISHABLE_KEY,
  })
  return client
}
