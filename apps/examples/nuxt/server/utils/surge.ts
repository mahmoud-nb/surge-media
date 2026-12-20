import { createSurgeClient, type SurgeClient } from '@surge-media/client'

let client: SurgeClient | undefined

/** Client SurgeMedia du serveur (clé publique du projet de test). */
export function useSurge(): SurgeClient {
  const { surge } = useRuntimeConfig()
  client ??= createSurgeClient({ baseUrl: surge.baseUrl, projectId: surge.projectId, publishableKey: surge.publishableKey })
  return client
}
