import type { Media, TransformFormat } from '../types'
import { DEV_MODE } from '../ui/dev'
import { placeholderOpaque, placeholderStyle } from '../ui/placeholder'
import { cssText } from '../ui/styles'
import { mediaUrl, PRESET_NAME_PATTERN } from '../urls/media-url'
import { derivedSourceSize, DEFAULT_WIDTHS } from '../urls/srcset'
import { DEFAULT_MAX_DIMENSION, type TransformFit, type TransformGravity, type TransformOptions } from '../urls/transform'

/**
 * Noyau commun des intégrations de frameworks (Nuxt Image, Next.js, Astro ; architecture-integrations.md § 3) :
 * fonctions pures qui traduisent les paramètres d'un composant d'image en URL de dérivé SurgeMedia, en forme
 * canonique (`buildTransform`, la même que `SmImage`). Aucun appel réseau : utilisables au rendu serveur, au build
 * et dans le navigateur.
 */

/** Réglages communs aux trois intégrations. */
export interface SurgeIntegrationOptions {
  /** Origine du serveur SurgeMedia (`https://media.example.com`), pour une source donnée en chemin relatif. */
  baseURL?: string
  /**
   * Échelle des largeurs (`DEFAULT_WIDTHS` par défaut : 320 à 2560) : chaque largeur demandée est arrondie à
   * l'échelon supérieur, et la plus grande largeur sert au-delà. `false` : largeurs exactes du framework.
   */
  widths?: readonly number[] | false
  /** Format d'une image demandée sans format, ou dans un format que le serveur ne produit pas (`webp` par défaut). */
  format?: TransformFormat
  /** Dimension maximale d'un dérivé sur le serveur (`NUXT_MEDIA_TRANSFORM_MAX_DIMENSION`, 4096 par défaut). */
  maxDimension?: number
}

/** Paramètres d'une image, déjà ramenés aux noms de SurgeMedia par l'intégration. */
export interface SurgeImageModifiers {
  width?: number
  height?: number
  fit?: TransformFit
  /** Ancrage de `cover` (`focal` par défaut). */
  gravity?: TransformGravity
  /** Qualité 1 à 100 ; absente = défaut du serveur selon le format. */
  quality?: number
  /** Format demandé par le framework (`jpeg` accepté ; format inconnu = `format` des réglages). */
  format?: string
  /** Fond `rrggbb` ou `#rrggbb` (`contain`, transparence vers JPEG). */
  background?: string
  /** Préréglage du serveur (`preview`, `full` ou un préréglage de l'espace) : remplace les autres paramètres. */
  preset?: string
}

/** Source SurgeMedia lue par `parseSurgeSource`. */
export interface SurgeSource {
  /** Gabarit `…/m/<id>/v<n>/{transform}/<nom>.{format}?…`, chaîne de requête (signature) conservée. */
  template: string
  id: string
  version: number
}

const SUPPORTED_FORMATS: readonly TransformFormat[] = ['avif', 'webp', 'jpg', 'png']
/** Segments réservés du serveur (pistes, rendus, streaming) : pas d'image à transformer. */
const RESERVED_SEGMENTS = new Set(['tracks', 'renditions', 'hls'])
const ID_PATTERN = /^[a-z0-9]{8,64}$/i
const VERSION_PATTERN = /^v(\d{1,9})$/

const warned = new Set<string>()

/** Avertissement unique, en développement seulement (`process.env.NODE_ENV`). */
export function warnOnce(message: string): void {
  if (!DEV_MODE || warned.has(message)) return
  warned.add(message)
  console.warn(`[surge-media] ${message}`)
}

/** Remet à zéro les avertissements déjà affichés (tests). */
export function resetWarnings(): void {
  warned.clear()
}

function splitUrl(src: string): { origin: string, path: string, query: string } | null {
  const hashless = src.split('#')[0]!
  const queryAt = hashless.indexOf('?')
  const query = queryAt >= 0 ? hashless.slice(queryAt) : ''
  const location = queryAt >= 0 ? hashless.slice(0, queryAt) : hashless
  const absolute = /^(https?:)?\/\/[^/]+/i.exec(location)
  if (absolute) return { origin: absolute[0], path: location.slice(absolute[0].length) || '/', query }
  if (location.startsWith('/')) return { origin: '', path: location, query }
  return null
}

/**
 * Lit une source SurgeMedia : gabarit `urlTemplate` de l'API (signature `derived` comprise), URL de l'original
 * (champ `url`), URL d'un dérivé (segment de transformation remplacé) ou chemin relatif `/m/…` complété par
 * `baseURL`. Null pour toute autre source (image locale, autre site, piste de texte, rendu vidéo, streaming).
 *
 * Le nom du fichier est purement indicatif pour le serveur : celui de la source est gardé.
 */
export function parseSurgeSource(src: string, baseURL?: string): SurgeSource | null {
  const parts = splitUrl(src.trim().replace(/%7Btransform%7D/gi, '{transform}').replace(/%7Bformat%7D/gi, '{format}'))
  if (!parts) return null
  const marker = parts.path.indexOf('/m/')
  if (marker < 0) return null
  const segments = parts.path.slice(marker + 3).split('/').filter(Boolean)
  if (segments.length < 3 || segments.length > 4) return null
  const [id, versionSegment] = segments as [string, string]
  const version = VERSION_PATTERN.exec(versionSegment)
  if (!ID_PATTERN.test(id) || !version) return null
  if (segments.length === 4 && RESERVED_SEGMENTS.has(segments[2]!)) return null

  const file = segments.at(-1)!
  const dot = file.lastIndexOf('.')
  const name = (dot > 0 ? file.slice(0, dot) : file) || 'media'
  const origin = parts.origin || (baseURL ? baseURL.replace(/\/+$/, '') : '')
  const prefix = parts.path.slice(0, marker)
  return {
    template: `${origin}${prefix}/m/${id}/${versionSegment}/{transform}/${name}.{format}${parts.query}`,
    id,
    version: Number(version[1]),
  }
}

/** Format de sortie : `jpeg` → `jpg` ; absent ou non produit par le serveur → `fallback`. */
export function integrationFormat(requested: string | undefined, fallback: TransformFormat = 'webp'): TransformFormat {
  if (!requested) return fallback
  const format = requested.toLowerCase() === 'jpeg' ? 'jpg' : requested.toLowerCase()
  if ((SUPPORTED_FORMATS as readonly string[]).includes(format)) return format as TransformFormat
  warnOnce(`Output format "${requested}" is not produced by SurgeMedia (avif, webp, jpg, png): "${fallback}" is used instead.`)
  return fallback
}

/**
 * Largeur arrondie à l'échelon supérieur de l'échelle (la plus grande largeur au-delà), bornée par
 * `maxDimension` ; sans échelle (`false`), la largeur demandée telle quelle.
 */
export function snapWidth(width: number, widths: readonly number[] | false = DEFAULT_WIDTHS, maxDimension = DEFAULT_MAX_DIMENSION): number {
  const requested = Math.max(1, Math.round(width))
  if (widths === false) return Math.min(requested, maxDimension)
  const ladder = [...new Set(widths)].filter(step => step > 0).sort((a, b) => a - b)
  if (ladder.length === 0) return Math.min(requested, maxDimension)
  const step = ladder.find(candidate => candidate >= requested) ?? ladder.at(-1)!
  return Math.min(step, maxDimension)
}

/** Couleur de fond `rrggbb` ; null (avec un avertissement) pour une valeur que le serveur ne lit pas. */
export function integrationBackground(value: string | undefined): string | null {
  if (!value) return null
  const hex = value.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{6}$/.test(hex)) return hex
  if (/^[0-9a-f]{3}$/.test(hex)) return hex.split('').map(digit => digit + digit).join('')
  warnOnce(`Background "${value}" is ignored: SurgeMedia expects a colour as #rrggbb.`)
  return null
}

/** Options de transformation SurgeMedia d'après des paramètres déjà traduits (largeur arrondie à l'échelle). */
export function integrationTransform(modifiers: SurgeImageModifiers, options: SurgeIntegrationOptions = {}): TransformOptions {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION
  const transform: TransformOptions = {}
  let width = modifiers.width && modifiers.width > 0 ? Math.round(modifiers.width) : undefined
  let height = modifiers.height && modifiers.height > 0 ? Math.round(modifiers.height) : undefined
  if (width) {
    const snapped = snapWidth(width, options.widths ?? DEFAULT_WIDTHS, maxDimension)
    if (height) height = Math.max(1, Math.round(height * snapped / width))
    width = snapped
  }
  if (width) transform.width = width
  if (height) transform.height = height
  if (width && height) {
    if (modifiers.fit) transform.fit = modifiers.fit
    if (modifiers.gravity) transform.gravity = modifiers.gravity
  }
  if (modifiers.quality !== undefined && Number.isFinite(modifiers.quality)) {
    transform.quality = Math.min(100, Math.max(1, Math.round(modifiers.quality)))
  }
  const background = integrationBackground(modifiers.background)
  if (background) transform.background = background
  return transform
}

/**
 * URL d'un dérivé SurgeMedia pour une source et des paramètres traduits ; null si la source n'est pas une URL
 * SurgeMedia (l'intégration rend alors l'image sans la transformer).
 */
export function surgeIntegrationUrl(src: string, modifiers: SurgeImageModifiers = {}, options: SurgeIntegrationOptions = {}): string | null {
  const source = parseSurgeSource(src, options.baseURL)
  if (!source) return null
  const format = integrationFormat(modifiers.format, options.format ?? 'webp')
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION
  if (modifiers.preset !== undefined) {
    if (PRESET_NAME_PATTERN.test(modifiers.preset)) return mediaUrl({ urlTemplate: source.template }, { preset: modifiers.preset, format })
    warnOnce(`Preset name "${modifiers.preset}" is invalid: it is ignored.`)
  }
  return mediaUrl({ urlTemplate: source.template }, { transform: integrationTransform(modifiers, options), format, maxDimension })
}

/** Erreur claire (développement) puis source rendue telle quelle : jamais de page cassée en production. */
export function unsupportedSource(src: string): string {
  warnOnce(`"${src}" is not a SurgeMedia media URL (/m/<id>/v<version>/…): the image is not transformed. Pass the media \`urlTemplate\` or \`url\` from the API.`)
  return src
}

/** Propriétés d'une image d'après un média de l'API (`<Image>` d'Astro ou de Next.js, `<NuxtImg>`). */
export interface SurgeImageProps {
  /** Gabarit des dérivés (signature comprise) ; l'URL de l'original pour un média sans dérivé. */
  src: string
  /** Dimensions affichées (celles de l'affiche pour une vidéo, de la pochette pour un son) ; absentes si inconnues. */
  width?: number
  height?: number
  /** Texte alternatif du média (`''` sans texte : à compléter, ou image décorative). */
  alt: string
  /**
   * Fond d'aperçu en texte CSS (`background-color: #845731`), seulement avec l'option `placeholder` et pour une
   * image opaque : attribut `style` d'un `<Image>` d'Astro ou d'une page HTML. Pas pour React (objet attendu) : le
   * `surgeImage` de `./next` ne le pose jamais ; passer `placeholderDataUrl(media)` à la propriété `placeholder`.
   */
  style?: string
}

/**
 * Source, dimensions et texte alternatif d'un média pour le composant d'image d'un framework, sans téléchargement
 * pour mesurer l'image (`inferSize` inutile). `width` : largeur d'affichage voulue, hauteur au même rapport.
 * `placeholder` (`color` ou `thumbhash`) : ajoute `style`, le fond d'aperçu en texte CSS. Sans script pour le
 * retirer, il reste derrière l'image : il n'est donc posé que sur une image opaque, qu'il ne traverse jamais.
 */
export function surgeImage(
  media: Pick<Media, 'url' | 'urlTemplate' | 'kind' | 'width' | 'height' | 'poster' | 'altText'> & Partial<Pick<Media, 'focalPoint' | 'placeholder'>>,
  options: { width?: number, placeholder?: 'color' | 'thumbhash' | 'none' } = {},
): SurgeImageProps {
  const props: SurgeImageProps = { src: media.urlTemplate ?? media.url, alt: media.altText ?? '' }
  const size = derivedSourceSize(media)
  if (size) {
    const width = options.width && options.width > 0 ? Math.round(options.width) : size.width
    props.width = width
    props.height = Math.max(1, Math.round(width * size.height / size.width))
  }
  if (options.placeholder && options.placeholder !== 'none' && placeholderOpaque(media)) {
    const style = cssText(placeholderStyle({ ...media, focalPoint: media.focalPoint ?? null }, options.placeholder))
    if (style) props.style = style
  }
  return props
}
