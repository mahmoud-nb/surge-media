import type { PropValues } from '../docs/values'
import { analyticsLines, connectionLines, tokenServerBlock } from './connection'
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

/** Mode d'aperçu choisi (`color` par défaut, comme les composants sans réglage global). */
function placeholderMode(props: PropValues): string {
  return (props.placeholder as string | undefined) ?? 'color'
}

/** Fond d'aperçu de l'élément, retiré à l'événement `event` (`load` d'une image, `play` d'une vidéo). */
function placeholderLines(context: CodeContext, element: string, style: string, event: string, indent = ''): string[] {
  return [
    `// ${context.t('code.comments.placeholder')}`,
    `Object.assign(${element}.style, ${style})`,
    `${element}.addEventListener('${event}', () => { ${element}.style.background = '' }, { once: true })`,
  ].map(line => indent + line)
}

/** Lignes communes de l'`<img>` (attributs de SmImage et de l'image de repli de SmPicture). */
function imageLines(context: CodeContext, set: string): string[] {
  const { props } = context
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
  if (placeholderMode(props) !== 'none') lines.push(...placeholderLines(context, 'img', 'imagePlaceholderStyle(media, options, settings)', 'load'))
  return lines
}

/** `<track>` des pistes de texte du média (sous-titres, chapitres). */
function trackLines(element: string): string[] {
  return [
    'for (const track of media.textTracks) {',
    `  ${element}.append(Object.assign(document.createElement('track'), {`,
    '    kind: track.kind,',
    '    srclang: track.language,',
    '    label: track.label,',
    '    src: track.url,',
    '    default: track.default,',
    '  }))',
    '}',
  ]
}

/** Lecteur vidéo natif : liste HLS d'abord (lecture native), puis les fichiers progressifs, affiche, pistes. */
function videoRecipe(context: CodeContext): ClientRecipe {
  const { props } = context
  const ambient = props.ambient === true
  const posterOptions: PropValues = {}
  if (props.poster === false) posterOptions.poster = false
  if (props.posterWidth !== undefined) posterOptions.posterWidth = props.posterWidth
  const sizeOptions: PropValues = {}
  if (props.width !== undefined) sizeOptions.width = props.width
  if (props.height !== undefined) sizeOptions.height = props.height
  const streaming = props.streaming !== 'off'
  const tracks = props.tracks !== false
  const imports = ['VIDEO_PLAYER_STYLE', 'videoLabel', 'videoPoster', 'videoSize']
  // Aperçu de l'affiche du média seulement (pas d'une affiche fournie en URL), comme SmVideo.
  const posterPlaceholder = placeholderMode(props) !== 'none' && (props.poster === undefined || props.poster === true)
  if (posterPlaceholder) imports.push('placeholderStyle')
  if (streaming) imports.push('HLS_MIME_TYPE', 'streamingUrl')
  if (ambient) imports.push('prefersReducedMotion')
  const lines = [
    `// ${context.t('code.comments.videoRecipe')}`,
    `const video = document.createElement('video')`,
    `video.className = 'sm-video__player'`,
  ]
  // Ambiance : les contrôles natifs restent (mise en pause, WCAG 2.2.2) ; SmVideo les remplace par son bouton pause.
  if (props.controls !== false) lines.push('video.controls = true')
  lines.push(
    `video.preload = ${jsString(props.lazy === true ? 'none' : (props.preload as string | undefined) ?? 'metadata')}`,
    'video.playsInline = true',
    `const poster = videoPoster(media, ${jsLiteral(posterOptions)}, settings)`,
    'if (poster) video.poster = poster',
    `const { width, height } = videoSize(media${Object.keys(sizeOptions).length > 0 ? `, ${jsLiteral(sizeOptions)}` : ''})`,
    'if (width) video.width = width',
    'if (height) video.height = height',
    `const label = videoLabel(media${props.label === undefined ? '' : `, ${jsString(props.label as string)}`})`,
    `if (label) video.setAttribute('aria-label', label)`,
  )
  if (streaming) {
    lines.push(
      'const stream = streamingUrl(media)',
      tracks ? `if (stream || media.textTracks.length > 0) video.crossOrigin = 'anonymous'` : `if (stream) video.crossOrigin = 'anonymous'`,
      `if (stream) video.append(Object.assign(document.createElement('source'), { src: stream, type: HLS_MIME_TYPE }))`,
    )
  }
  else if (tracks) {
    lines.push(`if (media.textTracks.length > 0) video.crossOrigin = 'anonymous'`)
  }
  lines.push(
    'for (const source of media.sources) {',
    `  video.append(Object.assign(document.createElement('source'), { src: source.url, type: source.type }))`,
    '}',
  )
  if (tracks) lines.push(...trackLines('video'))
  if (ambient) {
    lines.push(
      'video.muted = true',
      'video.loop = true',
      'if (!prefersReducedMotion()) void video.play()',
    )
  }
  lines.push('Object.assign(video.style, VIDEO_PLAYER_STYLE)')
  if (posterPlaceholder) {
    lines.push('if (poster) {', ...placeholderLines(context, 'video', `placeholderStyle(media, ${jsString(placeholderMode(props))})`, 'play', '  '), '}')
  }
  lines.push(`document.querySelector('#media')?.append(video)`)
  return { imports, render: lines.join('\n') }
}

/** Lecteur audio natif : sources dans l'ordre du serveur, pochette, pistes (la transcription : `bindTranscript`). */
function audioRecipe(context: CodeContext): ClientRecipe {
  const { props } = context
  const size = (props.coverSize as number | undefined) ?? 96
  const tracks = props.tracks !== false
  const cover = props.cover !== false
  const imports = ['AUDIO_PLAYER_STYLE', 'audioSources', 'videoLabel']
  if (cover) imports.push('audioCoverSource', 'audioCoverStyle')
  const coverPlaceholder = cover && placeholderMode(props) !== 'none'
  if (coverPlaceholder) imports.push('placeholderStyle')
  const lines = [`// ${context.t('code.comments.audioRecipe')}`]
  if (cover) {
    lines.push(
      `const cover = audioCoverSource(media, ${size}, settings)`,
      'if (cover) {',
      `  const img = document.createElement('img')`,
      `  img.className = 'sm-audio__cover'`,
      '  img.src = cover.src',
      '  if (cover.srcset) img.srcset = cover.srcset',
      `  img.width = ${size}`,
      `  img.height = ${size}`,
      `  img.alt = ''`,
      `  img.decoding = 'async'`,
      `  Object.assign(img.style, audioCoverStyle(media, ${size}))`,
      ...(coverPlaceholder ? placeholderLines(context, 'img', `placeholderStyle(media, ${jsString(placeholderMode(props))}, { aspect: 1 })`, 'load', '  ') : []),
      `  document.querySelector('#media')?.append(img)`,
      '}',
    )
  }
  lines.push(
    `const audio = document.createElement('audio')`,
    `audio.className = 'sm-audio__player'`,
  )
  if (props.controls !== false) lines.push('audio.controls = true')
  lines.push(
    `audio.preload = ${jsString((props.preload as string | undefined) ?? 'metadata')}`,
    `const label = videoLabel(media${props.label === undefined ? '' : `, ${jsString(props.label as string)}`})`,
    `if (label) audio.setAttribute('aria-label', label)`,
  )
  if (tracks) lines.push(`if (media.textTracks.length > 0) audio.crossOrigin = 'anonymous'`)
  lines.push(
    'for (const source of audioSources(media)) {',
    `  audio.append(Object.assign(document.createElement('source'), { src: source.url, type: source.type }))`,
    '}',
  )
  if (tracks) lines.push(...trackLines('audio'))
  lines.push('Object.assign(audio.style, AUDIO_PLAYER_STYLE)', `document.querySelector('#media')?.append(audio)`)
  return { imports, render: lines.join('\n') }
}

export function clientRecipe(context: CodeContext): ClientRecipe | null {
  const { props } = context
  if (context.doc.name === 'SmVideo') return videoRecipe(context)
  if (context.doc.name === 'SmAudio') return audioRecipe(context)
  if (context.doc.name === 'SmImage') {
    return {
      imports: ['imageSource', 'imageStyle', 'resolveAltText', ...(placeholderMode(props) === 'none' ? [] : ['imagePlaceholderStyle'])],
      render: [
        optionsDeclaration(props),
        'const set = imageSource(media, options, settings)',
        '',
        ...imageLines(context, 'set'),
        `document.querySelector('#media')?.append(img)`,
      ].join('\n'),
    }
  }
  if (context.doc.name === 'SmPicture') {
    return {
      imports: ['imageStyle', 'pictureSources', 'resolveAltText', ...(placeholderMode(props) === 'none' ? [] : ['imagePlaceholderStyle'])],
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
        ...imageLines(context, 'fallback'),
        'picture.append(img)',
        `document.querySelector('#media')?.append(picture)`,
      ].join('\n'),
    }
  }
  return null
}

/** Statistiques allumées : vue de l'élément rendu, lectures d'un lecteur (pas en mode ambiance, comme SmVideo). */
function signalLines(context: CodeContext): string[] {
  if (!context.analytics) return []
  const players: Record<string, string> = { SmVideo: 'video', SmAudio: 'audio' }
  const element = players[context.doc.name] ?? 'img'
  const lines = ['', `client.analytics.observeView(${element}, media.id)`]
  if (element !== 'img' && context.props.ambient !== true) lines.push(`client.analytics.trackPlayback(${element}, media.id)`)
  return lines
}

function generate(context: CodeContext): GeneratedCode | null {
  const recipe = clientRecipe(context)
  if (!recipe) return null
  const imports = ['createSurgeClient', 'displaySettings', 'knownPresets', 'projectSettings', ...recipe.imports].sort()
  const code = [
    `import {\n${imports.map(name => `  ${name},`).join('\n')}\n} from '@surge-media/client'`,
    '',
    `const client = createSurgeClient({\n${[...connectionLines(context), ...analyticsLines(context)].join('\n')}\n})`,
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
    ...signalLines(context),
  ].join('\n')
  const setup: CodeBlock[] = [{ language: 'bash', file: 'npm', code: 'npm install @surge-media/client' }]
  if (context.doc.credential === 'delegated') setup.push(tokenServerBlock(context))
  return { main: { language: 'ts', file: 'main.ts', code }, setup }
}

export const clientTarget: CodeTarget = { id: 'client', label: 'Client JavaScript', status: 'ready', generate }
