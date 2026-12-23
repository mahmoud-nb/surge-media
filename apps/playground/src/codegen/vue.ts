import { analyticsLines, connectionLines, tokenServerBlock } from './connection'
import { jsLiteral, jsString, vueAttribute, vueTag } from './format'
import { triggerOf } from '../docs/schema'
import { type CodeBlock, type CodeContext, type CodeTarget, type GeneratedCode, MEDIA_PLACEHOLDER } from './types'

/**
 * Cible Vue (PG9) : un composant `<script setup>` qui lit le média avec `useMedia()` (s'il en faut un) et rend le
 * composant avec les props modifiées seulement (PG10) ; la configuration montre le plugin (`createSurgeMedia`).
 */
/** `v-model` de la fiche (événements `update:…`) : une variable chacun, avec la valeur de l'aperçu ou celle par défaut. */
function modelNames(context: CodeContext): string[] {
  return Object.keys(context.doc.events).filter(name => name.startsWith('update:')).map(name => name.slice('update:'.length))
}

/** Composant qui reçoit une liste de médias et s'ouvre par un bouton de l'application (`SmLightbox`). */
function listExample(context: CodeContext): string {
  const { doc } = context
  const models = modelNames(context)
  const props = Object.entries(context.props).filter(([name]) => !models.includes(name)).map(([name, value]) => vueAttribute(name, value))
  return [
    '<script setup lang="ts">',
    `import { ${doc.name}, useMediaList } from '${doc.package}'`,
    'import { ref } from \'vue\'',
    '',
    `// ${context.t('code.comments.listMedia')}`,
    'const { items } = useMediaList({ query: { sort: \'oldest\' }, pageSize: 50 })',
    ...models.map(name => `const ${name} = ref(${jsLiteral(context.props[name] ?? doc.props[name]?.default)})`),
    '</script>',
    '',
    '<template>',
    ...(doc.trigger ? [`  <button type="button" @click="open = true">${doc.trigger[context.locale]}</button>`] : []),
    vueTag(doc.name, [...models.map(name => `v-model:${name}="${name}"`), ':media="items"', ...props]),
    '</template>',
  ].join('\n')
}

/** Choix de l'utilisateur (`doc.model`) : une variable du bon type, ou rien si le composant ne laisse pas choisir. */
function modelOf({ doc, props }: CodeContext): { name: string, declaration: string } | null {
  const { model } = doc
  const initial = model?.initial[String(props[model.prop] ?? doc.props[model.prop]?.default)]
  if (!model || initial === undefined) return null
  return { name: model.name, declaration: `const ${model.name} = ref<${initial === null ? 'string | null>(null)' : 'string[]>([])'}` }
}

/** Composant qui reçoit un média (`useMedia`), ou aucun. */
function singleExample(context: CodeContext): string {
  const { doc } = context
  const trigger = triggerOf(doc, context.props)
  const props = Object.entries(context.props).filter(([name]) => !trigger || name !== 'open').map(([name, value]) => vueAttribute(name, value))
  const model = modelOf(context)
  if (trigger) props.unshift('v-model:open="open"')
  if (model) props.unshift(`v-model="${model.name}"`)
  const script = doc.media
    ? [
        `import { ${doc.name}, useMedia } from '${doc.package}'`,
        '',
        `const { media } = useMedia(${jsString(context.mediaId ?? MEDIA_PLACEHOLDER)})`,
      ]
    : [
        `import { ${doc.name} } from '${doc.package}'`,
        ...(model ? ['import { ref } from \'vue\'', '', `// ${context.t('code.comments.selection')}`, model.declaration] : []),
        ...(trigger ? ['const open = ref(false)'] : []),
      ]
  const binding = doc.media?.prop === 'processing' ? ':processing="media.processing"' : ':media="media"'
  const attributes = doc.media ? ['v-if="media"', binding, ...props] : props
  return [
    '<script setup lang="ts">',
    ...script,
    '</script>',
    '',
    '<template>',
    ...(trigger ? [`  <button type="button" @click="open = true">${trigger[context.locale]}</button>`] : []),
    attributes.length > 0 ? vueTag(doc.name, attributes) : `  <${doc.name} />`,
    '</template>',
  ].join('\n')
}

function generate(context: CodeContext): GeneratedCode {
  const { doc } = context
  const code = doc.media?.prop === 'list' ? listExample(context) : singleExample(context)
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
