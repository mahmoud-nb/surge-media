import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { nodeTokenMiddleware, readTokenConfig } from './server/tokens'

/**
 * Playground des bibliothèques front (port 5173). Deux modes (architecture-playground.md, § 4.2, PG1) :
 * - `pnpm dev` (mode local) : core local, configuration dans `.env.local` (modèle `.env.example`) ;
 * - `pnpm dev:demo` / `pnpm build` (mode `demo`) : démo publique, valeurs publiques dans `.env.demo` (versionné),
 *   clé secrète dans `.env.demo.local` (jamais versionné).
 * Les paquets sont lus depuis leurs sources (rechargement à chaud). La clé secrète n'est lue que par le serveur
 * (Vite ici, `server/index.ts` en production) : aucune variable `VITE_`, rien de secret dans `define`.
 */
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url))

function packageVersion(path: string): string {
  return (JSON.parse(readFileSync(source(path), 'utf8')) as { version: string }).version
}

/** `POST /api/token` en développement : même code que le serveur de production, sans limite de débit. */
function delegatedTokens(env: Record<string, string>): Plugin {
  const { config, missing } = readTokenConfig(env, { rateLimits: null, uploadMaxFiles: 20 })
  const middleware = nodeTokenMiddleware(config, { missing })
  return {
    name: 'surge-media-delegated-tokens',
    configureServer(server) {
      server.middlewares.use('/api/token', (request, response) => void middleware(request, response))
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/token', (request, response) => void middleware(request, response))
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['SURGE_', 'PLAYGROUND_'])
  const demo = mode === 'demo'
  const resetInterval = Number(env.PLAYGROUND_DEMO_RESET_INTERVAL ?? (demo ? 120 : 0))
  return {
    plugins: [vue(), tailwindcss(), delegatedTokens({ PLAYGROUND_ORIGIN: 'http://localhost:5173', ...env })],
    define: {
      __PLAYGROUND__: JSON.stringify({
        mode: demo ? 'demo' : 'local',
        baseUrl: env.SURGE_BASE_URL ?? '',
        projectId: env.SURGE_PROJECT_ID ?? '',
        publishableKey: env.SURGE_PUBLISHABLE_KEY ?? '',
        demoResetInterval: Number.isInteger(resetInterval) && resetInterval > 0 ? resetInterval : 0,
        siteUrl: env.PLAYGROUND_SITE_URL ?? '',
        versions: {
          client: packageVersion('../../packages/client/package.json'),
          vue: packageVersion('../../packages/vue/package.json'),
        },
      }),
    },
    resolve: {
      alias: [
        { find: /^@surge-media\/(vue|client)\/style\.css$/, replacement: source('../../packages/client/src/styles/index.css') },
        { find: /^@surge-media\/vue$/, replacement: source('../../packages/vue/src/index.ts') },
        { find: /^@surge-media\/client$/, replacement: source('../../packages/client/src/index.ts') },
      ],
    },
    build: {
      // Deux pages : le playground et l'iframe de l'aperçu (preview.html, PG7). hls.js (≈ 580 Ko, chargé à la demande
      // par SmVideo) dépasse la limite par défaut de l'avertissement de taille.
      rolldownOptions: { input: { main: source('index.html'), preview: source('preview.html') } },
      chunkSizeWarningLimit: 600,
    },
    server: { port: 5173, strictPort: true },
    preview: { port: 5173, strictPort: true },
  }
})
