import { connectionLines } from '../codegen/connection'
import { jsString } from '../codegen/format'
import { type CodeBlock, MEDIA_PLACEHOLDER } from '../codegen/types'
import { config } from '../config'
import type { MessageKey } from '../i18n'

/**
 * Extraits de la page « Frameworks » (architecture-integrations.md § 11, IN-4) : configuration et page de Nuxt Image,
 * Next.js et Astro avec les valeurs publiques de la démo (adresse, projet, clé publique ; jamais de clé secrète) et
 * un média réel du catalogue. Même contenu que la page du site « Nuxt Image, Next.js et Astro ».
 */
export const FRAMEWORKS = ['nuxt', 'next', 'astro'] as const
export type Framework = typeof FRAMEWORKS[number]

export const FRAMEWORK_LABELS: Record<Framework, string> = { nuxt: 'Nuxt Image', next: 'Next.js', astro: 'Astro' }

type Translate = (key: MessageKey) => string

function clientLines(indent = ''): string[] {
  const connection = { baseUrl: config.baseUrl, projectId: config.projectId, publishableKey: config.publishableKey }
  return [
    `${indent}const surge = createSurgeClient({`,
    ...connectionLines({ doc: { credential: 'publishable' }, connection }, `${indent}  `),
    `${indent}})`,
  ]
}

function nuxt(mediaId: string, t: Translate): CodeBlock[] {
  return [
    {
      language: 'ts',
      file: 'nuxt.config.ts',
      code: [
        'export default defineNuxtConfig({',
        `  modules: ['@nuxt/image'],`,
        '  image: {',
        `    provider: 'surgeMedia',`,
        '    providers: {',
        '      surgeMedia: {',
        `        provider: '@surge-media/client/nuxt-image',`,
        `        options: { baseURL: ${jsString(config.baseUrl)} },`,
        '      },',
        '    },',
        '  },',
        '})',
      ].join('\n'),
    },
    {
      language: 'vue',
      file: 'pages/index.vue',
      code: [
        '<script setup lang="ts">',
        `import { createSurgeClient, placeholderDataUrl, surgeImage } from '@surge-media/client'`,
        '',
        ...clientLines(),
        `const { data: hero } = await useAsyncData('hero', () => surge.media.get(${jsString(mediaId)}))`,
        '</script>',
        '',
        '<template>',
        `  <!-- ${t('frameworks.comments.sizes')} -->`,
        '  <NuxtImg',
        '    v-if="hero"',
        '    v-bind="surgeImage(hero)"',
        '    sizes="sm:100vw md:50vw lg:640px"',
        '    :placeholder="placeholderDataUrl(hero) ?? undefined"',
        '  />',
        '</template>',
      ].join('\n'),
    },
  ]
}

function next(mediaId: string, t: Translate): CodeBlock[] {
  return [
    {
      language: 'ts',
      file: 'image-loader.ts',
      code: [
        `'use client'`,
        `import { createSurgeLoader } from '@surge-media/client/next'`,
        '',
        `export default createSurgeLoader({ baseURL: ${jsString(config.baseUrl)} })`,
      ].join('\n'),
    },
    {
      language: 'ts',
      file: 'next.config.ts',
      code: [
        `import type { NextConfig } from 'next'`,
        '',
        'const config: NextConfig = {',
        '  images: {',
        `    loader: 'custom',`,
        `    loaderFile: './image-loader.ts',`,
        `    // ${t('frameworks.comments.scale')}`,
        '    deviceSizes: [640, 768, 1024, 1280, 1600, 1920, 2560],',
        '    imageSizes: [320, 480],',
        '  },',
        '}',
        '',
        'export default config',
      ].join('\n'),
    },
    {
      language: 'tsx',
      file: 'app/page.tsx',
      code: [
        `import { createSurgeClient } from '@surge-media/client'`,
        `import { placeholderDataUrl, surgeImage } from '@surge-media/client/next'`,
        `import Image from 'next/image'`,
        '',
        ...clientLines(),
        '',
        'export default async function Home() {',
        `  const hero = await surge.media.get(${jsString(mediaId)})`,
        '  return (',
        '    <Image',
        '      {...surgeImage(hero)}',
        '      sizes="(min-width: 1024px) 640px, 100vw"',
        `      placeholder={placeholderDataUrl(hero) ?? 'empty'}`,
        '      preload',
        '    />',
        '  )',
        '}',
      ].join('\n'),
    },
  ]
}

function astro(mediaId: string, t: Translate): CodeBlock[] {
  return [
    {
      language: 'ts',
      file: 'astro.config.mjs',
      code: [
        `import { defineConfig } from 'astro/config'`,
        '',
        'export default defineConfig({',
        '  image: {',
        '    service: {',
        `      entrypoint: '@surge-media/client/astro',`,
        `      config: { baseURL: ${jsString(config.baseUrl)} },`,
        '    },',
        '  },',
        '})',
      ].join('\n'),
    },
    {
      language: 'astro',
      file: 'src/pages/index.astro',
      code: [
        '---',
        `import { createSurgeClient } from '@surge-media/client'`,
        `import { surgeImage } from '@surge-media/client/astro'`,
        `import { Image, Picture } from 'astro:assets'`,
        '',
        ...clientLines(),
        `const hero = await surge.media.get(${jsString(mediaId)})`,
        '---',
        `<!-- ${t('frameworks.comments.color')} -->`,
        `<Image {...surgeImage(hero, { width: 640, placeholder: 'color' })} layout="constrained" />`,
        '',
        `<!-- ${t('frameworks.comments.picture')} -->`,
        `<Picture {...surgeImage(hero, { width: 480 })} formats={['avif', 'webp']} fallbackFormat="jpg" />`,
      ].join('\n'),
    },
  ]
}

/** Fichiers à écrire pour un framework, avec un média du catalogue (ou un identifiant fictif s'il n'y en a pas). */
export function frameworkSnippets(framework: Framework, mediaId: string | null, t: Translate): CodeBlock[] {
  const id = mediaId ?? MEDIA_PLACEHOLDER
  if (framework === 'nuxt') return nuxt(id, t)
  if (framework === 'next') return next(id, t)
  return astro(id, t)
}
