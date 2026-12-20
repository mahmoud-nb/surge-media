import { defineConfig } from 'astro/config'

/**
 * Exemple Astro 7 (architecture-integrations.md § 6) : `<Image>`, `<Picture>` et `getImage()` passent par le
 * service d'images externe de SurgeMedia ; le build statique lit les médias du projet de test et ne génère aucun
 * fichier d'image.
 */
export default defineConfig({
  server: { port: 3103 },
  image: {
    service: { entrypoint: '@surge-media/client/astro', config: {} },
  },
})
