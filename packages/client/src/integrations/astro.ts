import type { TransformFormat } from '../types'
import { FORMAT_MIME_TYPES } from '../urls/media-url'
import type { TransformFit, TransformGravity } from '../urls/transform'
import {
  integrationFormat,
  parseSurgeSource,
  snapWidth,
  type SurgeImageModifiers,
  type SurgeIntegrationOptions,
  surgeIntegrationUrl,
  unsupportedSource,
  warnOnce,
} from './core'

/**
 * Service d'images externe d'Astro (`@surge-media/client/astro`, architecture-integrations.md § 6) : `<Image>`,
 * `<Picture>` et `getImage()` produisent des URL de dérivés SurgeMedia ; aucun fichier n'est généré par le site.
 * Types locaux (même forme que `ExternalImageService` d'Astro) : rien n'est importé d'`astro`.
 *
 * ```js
 * // astro.config.mjs
 * image: { service: { entrypoint: '@surge-media/client/astro', config: { baseURL: 'https://media.example.com' } } }
 * ```
 *
 * Le service remplace celui d'Astro pour toutes les images : une image importée du projet est rendue sans
 * transformation (à envoyer dans SurgeMedia, ou à placer dans `public/`).
 */

/** Réglages du service (`image.service.config`). */
export type SurgeAstroOptions = SurgeIntegrationOptions

/** Image importée du projet (`ImageMetadata` d'Astro). */
interface AstroImageMetadata {
  src: string
  width: number
  height: number
  format: string
}

/** Options d'une image (`ImageTransform` d'Astro) et propriétés propres à SurgeMedia. */
export interface SurgeAstroImage {
  src: string | AstroImageMetadata
  width?: number
  height?: number
  format?: string
  quality?: number | string
  fit?: string
  position?: string
  background?: string
  /** Ancrage de `cover` (prioritaire sur `position`) : `focal` (défaut), `attention`, `entropy`, points cardinaux. */
  gravity?: TransformGravity
  /** Préréglage du serveur, à la place des autres paramètres. */
  preset?: string
  [key: string]: unknown
}

/** Options reçues du composant : largeurs (`layout`, `widths`) ou densités du srcset en plus. */
export interface SurgeAstroTransform extends SurgeAstroImage {
  widths?: number[]
  densities?: (number | `${number}x`)[]
}

interface AstroImageConfig {
  service?: { config?: SurgeAstroOptions }
}

/** Options d'une entrée du srcset : dimensions fixées, sans liste de largeurs ni de densités. */
type SurgeAstroSrcSetTransform = SurgeAstroImage & { src: string }

interface AstroSrcSetValue {
  transform: SurgeAstroSrcSetTransform
  descriptor?: string
  attributes?: Record<string, unknown>
}

/** Service d'images externe d'Astro (`ExternalImageService`). */
export interface SurgeAstroService {
  validateOptions: <T extends SurgeAstroTransform>(options: T, imageConfig: AstroImageConfig) => T
  getURL: (options: SurgeAstroTransform, imageConfig: AstroImageConfig) => string
  getSrcSet: (options: SurgeAstroTransform, imageConfig: AstroImageConfig) => AstroSrcSetValue[]
  getHTMLAttributes: (options: SurgeAstroTransform, imageConfig: AstroImageConfig) => Record<string, unknown>
}

/** Qualités nommées d'Astro (mêmes valeurs que son service sharp). */
const NAMED_QUALITIES: Readonly<Record<string, number>> = { low: 25, mid: 50, high: 80, max: 100 }
const FITS: Readonly<Record<string, TransformFit | null>> = {
  'cover': 'cover',
  'contain': 'contain',
  'fill': 'fill',
  'inside': 'inside',
  'outside': 'outside',
  'scale-down': 'inside',
  // Comme le service d'Astro : `none` ne règle que le CSS, l'image est redimensionnée comme sans `fit`.
  'none': null,
}
const GRAVITIES: readonly string[] = [
  'focal', 'center', 'north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'attention', 'entropy',
]
/** `position` d'Astro (mots de `object-position`) → ancrage SurgeMedia. */
const POSITIONS: Readonly<Record<string, TransformGravity>> = {
  'top': 'north',
  'bottom': 'south',
  'left': 'west',
  'right': 'east',
  'left top': 'northwest',
  'right top': 'northeast',
  'bottom left': 'southwest',
  'bottom right': 'southeast',
}
/** Propriétés consommées par le service, jamais rendues comme attributs HTML. */
const SERVICE_PROPS = new Set([
  'src', 'width', 'height', 'format', 'quality', 'densities', 'widths', 'formats', 'layout', 'priority', 'fit', 'position',
  'background', 'gravity', 'preset',
])

function config(imageConfig: AstroImageConfig): SurgeAstroOptions {
  return imageConfig.service?.config ?? {}
}

function quality(value: number | string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value === 'string' && value in NAMED_QUALITIES) return NAMED_QUALITIES[value]
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function gravity(options: SurgeAstroTransform): TransformGravity | undefined {
  if (options.gravity) {
    if (GRAVITIES.includes(options.gravity)) return options.gravity
    warnOnce(`Gravity "${options.gravity}" is not supported by SurgeMedia: it is ignored.`)
  }
  if (!options.position) return undefined
  const position = options.position.trim().toLowerCase()
  // `center` est la valeur qu'Astro impose aux images `layout` : elle laisse le point d'intérêt du média (qui
  // retombe sur le centre sans point d'intérêt) ; centre strict : `gravity="center"`.
  if (position === 'center' || position === 'center center') return undefined
  if (GRAVITIES.includes(position)) return position as TransformGravity
  // « center top » = « top ».
  const words = position.split(/\s+/).filter(word => word !== 'center').sort().join(' ')
  const mapped = POSITIONS[words]
  if (mapped) return mapped
  warnOnce(`Position "${options.position}" has no SurgeMedia equivalent (keywords only): the media focal point is used.`)
  return undefined
}

/** Options d'Astro → paramètres SurgeMedia. */
export function astroModifiers(options: SurgeAstroTransform): SurgeImageModifiers {
  const modifiers: SurgeImageModifiers = {
    width: options.width,
    height: options.height,
    quality: quality(options.quality),
    format: options.format,
    background: options.background,
    gravity: gravity(options),
    preset: options.preset,
  }
  if (options.fit) {
    const fit = FITS[options.fit]
    if (fit) modifiers.fit = fit
    else if (fit === undefined) warnOnce(`Astro fit "${options.fit}" is not supported: "cover" is used.`)
  }
  return modifiers
}

function isSurgeSource(src: SurgeAstroTransform['src'], imageConfig: AstroImageConfig): src is string {
  return typeof src === 'string' && parseSurgeSource(src, config(imageConfig).baseURL) !== null
}

const service: SurgeAstroService = {
  validateOptions(options, imageConfig) {
    if (typeof options.src !== 'string') {
      warnOnce(`The SurgeMedia image service does not transform project images ("${options.src.src}"): upload them to SurgeMedia or place them in public/.`)
      return options
    }
    if (!isSurgeSource(options.src, imageConfig)) return options
    options.format = integrationFormat(options.format, config(imageConfig).format ?? 'webp')
    if (options.width) options.width = Math.round(options.width)
    if (options.height) options.height = Math.round(options.height)
    delete options.layout
    return options
  },

  getURL(options, imageConfig) {
    if (typeof options.src !== 'string') return options.src.src
    return surgeIntegrationUrl(options.src, astroModifiers(options), config(imageConfig)) ?? unsupportedSource(options.src)
  },

  getSrcSet(options, imageConfig) {
    const src = options.src
    if (!isSurgeSource(src, imageConfig)) return []
    const settings = config(imageConfig)
    const { width, height, widths, densities, ...rest } = options
    const aspect = width && height ? width / height : null
    // Densités (taille fixe) ou largeurs (`layout`, `widths`) ; chaque largeur ramenée à l'échelle, une seule
    // entrée par fichier : le descripteur `w` est la largeur réellement demandée au serveur.
    const candidates: { width: number, density?: number }[] = []
    if (densities?.length && width) {
      const values = [...new Set(densities.map(density => typeof density === 'number' ? density : Number.parseFloat(density)))]
        .filter(density => density > 0)
        .sort((a, b) => a - b)
      for (const density of values) candidates.push({ width: width * density, density })
    }
    else if (widths?.length) {
      for (const requested of [...widths].sort((a, b) => a - b)) candidates.push({ width: requested })
    }
    const format = (options.format ?? settings.format ?? 'webp') as TransformFormat
    const seen = new Set<number>()
    const values: AstroSrcSetValue[] = []
    for (const candidate of candidates) {
      const actual = snapWidth(candidate.width, settings.widths, settings.maxDimension)
      if (seen.has(actual)) continue
      seen.add(actual)
      const transform: SurgeAstroSrcSetTransform = { ...rest, src, width: actual }
      if (aspect) transform.height = Math.max(1, Math.round(actual / aspect))
      const descriptor = candidate.density === undefined ? `${actual}w` : `${candidate.density}x`
      values.push({ transform, descriptor, attributes: { type: FORMAT_MIME_TYPES[format] } })
    }
    return values
  },

  getHTMLAttributes(options) {
    const attributes: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(options)) {
      if (!SERVICE_PROPS.has(key)) attributes[key] = value
    }
    if (options.width) attributes.width = options.width
    if (options.height) attributes.height = options.height
    attributes.loading ??= 'lazy'
    attributes.decoding ??= 'async'
    return attributes
  },
}

export default service

export { surgeImage } from './core'
export { placeholderColor, placeholderDataUrl, placeholderStyle } from '../ui/placeholder'
export type { SurgeImageProps, SurgeIntegrationOptions } from './core'
