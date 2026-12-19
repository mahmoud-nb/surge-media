import { defineConfig } from 'tsdown'

// Build du client : ESM seul, types, aucune dépendance d'exécution imposée (navigateur, Node, edge). Entrées :
// le client (`.`), l'aide côté serveur (`./server`, clé secrète), que l'entrée principale n'importe jamais, et les
// intégrations de frameworks (`./nuxt-image`, `./next`, `./astro`), qui n'importent rien de leur framework.
export default defineConfig({
  entry: {
    'index': 'src/index.ts',
    'server': 'src/server.ts',
    'nuxt-image': 'src/integrations/nuxt-image.ts',
    'next': 'src/integrations/next.ts',
    'astro': 'src/integrations/astro.ts',
  },
  outDir: 'dist',
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  fixedExtension: true,
  dts: true,
  sourcemap: true,
  clean: true,
})
