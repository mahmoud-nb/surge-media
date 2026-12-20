import type { NextConfig } from 'next'

/**
 * Exemple Next.js 16 (architecture-integrations.md § 5) : `next/image` passe par le chargeur SurgeMedia. Largeurs
 * alignées sur l'échelle du client (320 à 2560) : chaque largeur proposée par Next est un dérivé distinct.
 */
const config: NextConfig = {
  images: {
    loader: 'custom',
    loaderFile: './image-loader.ts',
    deviceSizes: [640, 768, 1024, 1280, 1600, 1920, 2560],
    imageSizes: [320, 480],
  },
  // Application d'exemple privée : pas de fichier AGENTS.md écrit par `next dev`.
  agentRules: false,
  experimental: { agentUpgrade: false },
}

export default config
