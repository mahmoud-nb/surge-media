/**
 * Exemple Nuxt 4 + Nuxt Image 2 (architecture-integrations.md § 4) : `<NuxtImg>` et `<NuxtPicture>` passent par le
 * fournisseur SurgeMedia. Les médias sont lus côté serveur (server/api) avec la clé publique du projet de test.
 * La page `/gallery` montre aussi les composants de `@surge-media/vue` (app/plugins/surge-media.ts).
 */
export default defineNuxtConfig({
  modules: ['@nuxt/image'],
  css: ['@surge-media/vue/style.css'],
  devtools: { enabled: false },
  app: { head: { title: 'SurgeMedia × Nuxt', htmlAttrs: { lang: 'en' } } },
  devServer: { port: 3101 },
  compatibilityDate: '2026-09-26',
  runtimeConfig: {
    surge: {
      baseUrl: process.env.SURGE_BASE_URL ?? 'http://localhost:3000',
      projectId: process.env.SURGE_PROJECT_ID ?? '',
      publishableKey: process.env.SURGE_PUBLISHABLE_KEY ?? '',
    },
  },
  image: {
    provider: 'surgeMedia',
    providers: {
      // Nom de paquet : résolu par Nuxt Image (resolvePath de @nuxt/kit).
      surgeMedia: { provider: '@surge-media/client/nuxt-image', options: { baseURL: process.env.SURGE_BASE_URL } },
    },
  },
})
