import { defineConfig } from 'tsdown'

/**
 * Serveur de jetons du playground public (`pnpm build:server`) : un seul fichier ESM pour Node 24, sources du
 * client comprises (`@surge-media/client/server`), sans dépendance à installer sur le VPS.
 */
export default defineConfig({
  entry: { index: 'server/index.ts' },
  outDir: 'dist-server',
  format: 'esm',
  platform: 'node',
  target: 'node24',
  dts: false,
  clean: true,
  outExtensions: () => ({ js: '.mjs' }),
})
