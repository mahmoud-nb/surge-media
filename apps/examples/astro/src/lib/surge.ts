import { createSurgeClient, isSurgeApiError, type Media } from '@surge-media/client'

const projectId = import.meta.env.SURGE_PROJECT_ID ?? ''

/**
 * Client SurgeMedia du build (clé publique du projet de test, `.env.local`). Sans projet configuré (CI : aucun core
 * joignable), pas de client : `createSurgeClient` exige un `projectId`.
 */
const surge = projectId
  ? createSurgeClient({
      baseUrl: import.meta.env.SURGE_BASE_URL ?? 'http://localhost:3000',
      projectId,
      publishableKey: import.meta.env.SURGE_PUBLISHABLE_KEY,
    })
  : null

/**
 * Images publiques du projet de test ; aucune sans projet configuré (le build vérifie alors que les pages compilent) ou
 * si le core n'est pas démarré : le build continue avec un avertissement. Toute autre erreur (clé refusée, projet
 * inconnu…) arrête le build.
 */
export async function listImages(limit = 6): Promise<Media[]> {
  if (!surge) return []
  try {
    const { items } = await surge.media.list({ kind: 'image', limit })
    return items
  }
  catch (error) {
    if (!isSurgeApiError(error) || error.code !== 'NETWORK_ERROR') throw error
    console.warn('SurgeMedia is unreachable (SURGE_BASE_URL): pages are built without images. Start the core, then build again.')
    return []
  }
}
