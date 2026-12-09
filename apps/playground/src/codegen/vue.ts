import { connectionLines, tokenServerBlock } from './connection'
import { jsString, vueAttribute, vueTag } from './format'
import { type CodeBlock, type CodeContext, type CodeTarget, type GeneratedCode, MEDIA_PLACEHOLDER } from './types'

/**
 * Cible Vue (PG9) : un composant `<script setup>` qui lit le média avec `useMedia()` et rend le composant avec les
 * props modifiées seulement (PG10) ; la configuration montre le plugin (`createSurgeMedia`).
 */
function generate(context: CodeContext): GeneratedCode {
  const { doc } = context
  const attributes = ['v-if="media"', ':media="media"', ...Object.entries(context.props).map(([name, value]) => vueAttribute(name, value))]
  const code = [
    '<script setup lang="ts">',
    `import { ${doc.name}, useMedia } from '${doc.package}'`,
    '',
    `const { media } = useMedia(${jsString(context.mediaId ?? MEDIA_PLACEHOLDER)})`,
    '</script>',
    '',
    '<template>',
    vueTag(doc.name, attributes),
    '</template>',
  ].join('\n')
  const plugin = [
    `import { createSurgeMedia } from '${doc.package}'`,
    `import '${doc.package}/style.css' // ${context.t('code.comments.theme')}`,
    '',
    'app.use(createSurgeMedia({',
    ...connectionLines(context),
    '}))',
  ].join('\n')
  const setup: CodeBlock[] = [
    { language: 'bash', file: 'npm', code: `npm install ${doc.package}` },
    { language: 'ts', file: 'main.ts', code: plugin },
  ]
  if (doc.credential === 'delegated') setup.push(tokenServerBlock(context))
  return { main: { language: 'vue', file: `${doc.name}Example.vue`, code }, setup }
}

export const vueTarget: CodeTarget = { id: 'vue', label: 'Vue', status: 'ready', generate }
