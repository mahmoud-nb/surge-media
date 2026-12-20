import { createSurgeClient } from '@surge-media/client'

/** Client SurgeMedia du build (clé publique du projet de test, `.env.local`). */
export const surge = createSurgeClient({
  baseUrl: import.meta.env.SURGE_BASE_URL ?? 'http://localhost:3000',
  projectId: import.meta.env.SURGE_PROJECT_ID ?? '',
  publishableKey: import.meta.env.SURGE_PUBLISHABLE_KEY,
})
