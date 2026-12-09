import type { PropValues } from '../docs/values'
import { connectionLines, tokenServerBlock } from './connection'
import { jsLiteral, jsObjectBlock, jsString } from './format'
import { type CodeBlock, type CodeContext, type CodeTarget, type GeneratedCode, MEDIA_PLACEHOLDER } from './types'

/**
 * Cible « Client JavaScript » (PG9) : `@surge-media/client` sans framework, la logique même des composants
 * (`imageSource()`, `pictureSources()`…). Le rendu produit les mêmes attributs que le composant Vue : un test exécute
 * la partie `render` dans happy-dom et la compare au rendu serveur du composant (§ 4.5).
 */

/** Props passées à `resolveAltText()` et posées sur l'élément, pas dans les options de la logique d'image. */
const ELEMENT_PROPS = new Set(['alt', 'decorative', 'loading', 'fetchpriority', 'decoding', 'priority'])

export interface ClientRecipe {
  /** Fonctions importées de `@surge-media/client` en plus de la connexion et des réglages. */
  imports: string[]
  /** Code qui construit l'élément à partir de `media` et `settings` ; JavaScript valide une fois ` as const` retiré. */
  render: string
}

function optionsDeclaration(props: PropValues): string {
  const options = Object.fromEntries(Object.entries(props).filter(([name]) => !ELEMENT_PROPS.has(name)))
  return Object.keys(options).length > 0 ? `const options = ${jsObjectBlock(options)} as const` : 'const options = {}'
}

function altExpression(props: PropValues): string {
  const options: PropValues = {}
  if (props.alt !== undefined) options.alt = props.alt
  if (props.decorative === true) options.decorative = true
  return Object.keys(options).length > 0 ? `resolveAltText(media, ${jsLiteral(options)})` : 'resolveAltText(media)'
}

/** Lignes communes de l'`<img>` (attributs de SmImage et de l'image de repli de SmPicture). */
function imageLines(props: PropValues, set: string): string[] {
  const priority = props.priority === true
  const lines = [
    `const img = document.createElement('img')`,
    `img.className = 'sm-image'`,
    `img.src = ${set}.src`,
    `if (${set}.srcset) {`,
    `  img.srcset = ${set}.srcset`,
    `  if (${set}.sizes) img.sizes = ${set}.sizes`,
    `}`,
    `if (${set}.width) img.width = ${set}.width`,
    `if (${set}.height) img.height = ${set}.height`,
    `img.alt = ${altExpression(props)}`,
    `img.loading = ${jsString(priority ? 'eager' : (props.loading as string | undefined) ?? 'lazy')}`,
  ]
  const fetchPriority = priority ? 'high' : props.fetchpriority as string | undefined
  if (fetchPriority) lines.push(`img.setAttribute('fetchpriority', ${jsString(fetchPriority)})`)
  lines.push(
    `img.decoding = ${jsString((props.decoding as string | undefined) ?? 'async')}`,
    `Object.assign(img.style, imageStyle(media, ${set}, options))`,
  )
  return lines
}

export function clientRecipe(context: CodeContext): ClientRecipe | null {
  const { props } = context
  if (context.doc.name === 'SmImage') {
    return {
      imports: ['imageSource', 'imageStyle', 'resolveAltText'],
      render: [
        optionsDeclaration(props),
        'const set = imageSource(media, options, settings)',
        '',
        ...imageLines(props, 'set'),
        `document.querySelector('#media')?.append(img)`,
      ].join('\n'),
    }
  }
  if (context.doc.name === 'SmPicture') {
    return {
      imports: ['imageStyle', 'pictureSources', 'resolveAltText'],
      render: [
        optionsDeclaration(props),
        'const { sources, fallback } = pictureSources(media, options, settings)',
        '',
        `const picture = document.createElement('picture')`,
        `picture.className = 'sm-picture'`,
        'for (const tag of sources) {',
        `  const source = document.createElement('source')`,
        '  if (tag.media) source.media = tag.media',
        '  source.type = tag.type',
        '  source.srcset = tag.srcset',
        '  if (tag.sizes) source.sizes = tag.sizes',
        '  if (tag.width) source.width = tag.width',
        '  if (tag.height) source.height = tag.height',
        '  picture.append(source)',
        '}',
        ...imageLines(props, 'fallback'),
        'picture.append(img)',
        `document.querySelector('#media')?.append(picture)`,
      ].join('\n'),
    }
  }
  return null
}

function generate(context: CodeContext): GeneratedCode | null {
  const recipe = clientRecipe(context)
  if (!recipe) return null
  const imports = ['createSurgeClient', 'displaySettings', 'knownPresets', 'projectSettings', ...recipe.imports].sort()
  const code = [
    `import {\n${imports.map(name => `  ${name},`).join('\n')}\n} from '@surge-media/client'`,
    '',
    `const client = createSurgeClient({\n${connectionLines(context).join('\n')}\n})`,
    '',
    `// ${context.t('code.comments.loadMedia')}`,
    'const [media, project, presets] = await Promise.all([',
    `  client.media.get(${jsString(context.mediaId ?? MEDIA_PLACEHOLDER)}),`,
    '  client.project(),',
    '  client.presets(),',
    '])',
    'const settings = displaySettings(projectSettings(project), knownPresets(presets))',
    '',
    recipe.render,
  ].join('\n')
  const setup: CodeBlock[] = [{ language: 'bash', file: 'npm', code: 'npm install @surge-media/client' }]
  if (context.doc.credential === 'delegated') setup.push(tokenServerBlock(context))
  return { main: { language: 'ts', file: 'main.ts', code }, setup }
}

export const clientTarget: CodeTarget = { id: 'client', label: 'Client JavaScript', status: 'ready', generate }
