import { connectionLines, tokenServerBlock } from '../codegen/connection'
import type { CodeBlock } from '../codegen/types'
import { config } from '../config'
import type { DocCredential } from '../docs/schema'
import type { MessageKey } from '../i18n'

/**
 * Extraits des pages Accueil, Installation et Clé publique seule : mêmes générateurs que l'atelier (identifiants
 * réels de la démo, jamais de clé secrète), pour qu'un extrait copié ici et un code d'atelier restent identiques.
 */
export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn'] as const
export type PackageManager = typeof PACKAGE_MANAGERS[number]

export function installCommand(manager: PackageManager, name = '@surge-media/vue'): string {
  return manager === 'npm' ? `npm install ${name}` : `${manager} add ${name}`
}

type Translate = (key: MessageKey) => string

function connection() {
  return { baseUrl: config.baseUrl, projectId: config.projectId, publishableKey: config.publishableKey }
}

/** Plugin Vue (`main.ts`) avec la clé publique ou des jetons délégués. */
export function pluginSnippet(credential: DocCredential, t: Translate): CodeBlock {
  return {
    language: 'ts',
    file: 'main.ts',
    code: [
      `import { createSurgeMedia } from '@surge-media/vue'`,
      `import '@surge-media/vue/style.css' // ${t('code.comments.theme')}`,
      '',
      'app.use(createSurgeMedia({',
      ...connectionLines({ doc: { credential }, connection: connection() }),
      '}))',
    ].join('\n'),
  }
}

/** Client seul, sans framework. */
export function clientSnippet(credential: DocCredential): CodeBlock {
  return {
    language: 'ts',
    file: 'media.ts',
    code: [
      `import { createSurgeClient, mediaUrl } from '@surge-media/client'`,
      '',
      'const client = createSurgeClient({',
      ...connectionLines({ doc: { credential }, connection: connection() }),
      '})',
      '',
      `const { items } = await client.media.list({ kind: 'image', limit: 20 })`,
      `const urls = items.map(media => mediaUrl(media, { transform: { width: 800 }, format: 'avif' }))`,
    ].join('\n'),
  }
}

export function tokenServerSnippet(credential: DocCredential, t: Translate): CodeBlock {
  return tokenServerBlock({ doc: { credential }, t })
}

/** Jetons du thème (`--sm-*`), surchargés dans votre feuille de style. */
export const THEME_SNIPPET: CodeBlock = {
  language: 'css',
  file: 'style.css',
  code: `:root {
  --sm-radius: 0.75rem;
  --sm-color-primary: #4f46e5;
  --sm-color-primary-fg: #ffffff;
  --sm-font: "Inter", system-ui, sans-serif;
}`,
}

/** Galerie des médias publics (recette « Clé publique seule »). */
export function gallerySnippet(sizes: string): string {
  return `<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmImage, useSurgeMedia } from '@surge-media/vue'
import { onMounted, shallowRef } from 'vue'

const { client } = useSurgeMedia()
const items = shallowRef<Media[]>([])
onMounted(async () => {
  items.value = (await client!.media.list({ kind: 'image', limit: 50 })).items
})
</script>

<template>
  <div class="gallery">
    <SmImage
      v-for="media in items"
      :key="media.id"
      :media="media"
      aspect="4/3"
      sizes="${sizes}"
    />
  </div>
</template>`
}
