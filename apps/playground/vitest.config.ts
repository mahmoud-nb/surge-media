import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

/** Tests des modules du playground (serveur de jetons, textes, routes, créneaux de la démo) : sans vite.config.ts. */
export default defineConfig({
  plugins: [vue()],
  define: {
    __PLAYGROUND__: JSON.stringify({
      mode: 'local',
      baseUrl: 'http://localhost:3000',
      projectId: 'cmtest',
      publishableKey: '',
      demoResetInterval: 0,
      siteUrl: '',
      catalogFolder: '',
      versions: { client: '0.0.0', vue: '0.0.0' },
    }),
  },
  resolve: {
    alias: [
      { find: /^@surge-media\/client$/, replacement: fileURLToPath(new URL('../../packages/client/src/index.ts', import.meta.url)) },
      { find: /^@surge-media\/vue$/, replacement: fileURLToPath(new URL('../../packages/vue/src/index.ts', import.meta.url)) },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
