import { createSurgeClient } from '@surge-media/client'

/** Client SurgeMedia du serveur (clé publique du projet de test, `.env.local`). */
export const surge = createSurgeClient({
  baseUrl: process.env.SURGE_BASE_URL ?? 'http://localhost:3000',
  projectId: process.env.SURGE_PROJECT_ID ?? '',
  publishableKey: process.env.SURGE_PUBLISHABLE_KEY,
})
