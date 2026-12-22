import { analyticsLines, connectionLines, tokenServerBlock } from './connection'
import { jsString, vueAttribute, vueTag } from './format'
import { type CodeBlock, type CodeContext, type CodeTarget, type GeneratedCode, MEDIA_PLACEHOLDER } from './types'

/**
 * Cible Vue (PG9) : un composant `<script setup>` qui lit le média avec `useMedia()` (s'il en faut un) et rend le
 * composant avec les props modifiées seulement (PG10) ; la configuration montre le plugin (`createSurgeMedia`).
 */
function generate(context: CodeContext): GeneratedCode {
  const { doc } = context
  const props = Object.entries(context.props).map(([name, value]) => vueAttribute(name, value))
  const script = doc.media
    ? [
        `import { ${doc.name}, useMedia } from '${doc.package}'`,
        '',
        `const { media } = useMedia(${jsString(context.mediaId ?? MEDIA_PLACEHOLDER)})`,
      ]
    : [`import { ${doc.name} } from '${doc.package}'`]
  const binding = doc.media?.prop === 'processing' ? ':processing="media.processing"' : ':media="media"'
  const attributes = doc.media ? ['v-if="media"', binding, ...props] : props
  const code = [
    '<script setup lang="ts">',
    ...script,
    '</script>',
    '',
    '<template>',
    attributes.length > 0 ? vueTag(doc.name, attributes) : `  <${doc.name} />`,
    '</template>',
  ].join('\n')
  const plugin = [
    `import { createSurgeMedia } from '${doc.package}'`,
    `import '${doc.package}/style.css' // ${context.t('code.comments.theme')}`,
    '',
    'app.use(createSurgeMedia({',
    ...connectionLines(context),
    ...analyticsLines(context),
    '}))',
  ].join('\n')
  const setup: CodeBlock[] = [
    { language: 'bash', file: 'npm', code: `npm install ${doc.package}` },
    { language: 'ts', file: 'main.ts', code: plugin },
  ]
  if (doc.credential !== 'publishable') setup.push(tokenServerBlock(context))
  return { main: { language: 'vue', file: `${doc.name}Example.vue`, code }, setup }
}

export const vueTarget: CodeTarget = { id: 'vue', label: 'Vue', status: 'ready', generate }
