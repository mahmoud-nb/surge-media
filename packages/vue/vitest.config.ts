import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

/**
 * Tests des composants (`pnpm test`) : rendu serveur (`vue/server-renderer`) et montage dans happy-dom.
 * Le client est lu depuis ses sources (pas besoin de le construire avant).
 */
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@surge-media/client': fileURLToPath(new URL('../client/src/index.ts', import.meta.url)),
      // hls.js, chargé à la demande par le client : remplacé par un faux qui enregistre ses appels.
      'hls.js': fileURLToPath(new URL('./tests/fake-hls.ts', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'happy-dom',
  },
})
