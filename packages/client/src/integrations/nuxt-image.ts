import type { TransformFormat } from '../types'
import type { TransformFit, TransformGravity } from '../urls/transform'
import { type SurgeImageModifiers, type SurgeIntegrationOptions, surgeIntegrationUrl, unsupportedSource, warnOnce } from './core'

/**
 * Fournisseur Nuxt Image 2 (`@surge-media/client/nuxt-image`, architecture-integrations.md § 4) : traduit les
 * paramètres de `<NuxtImg>` et `<NuxtPicture>` en URL de dérivé SurgeMedia. Isomorphe (rendu serveur et
 * navigateur), sans appel réseau.
 *
 * Même contrat que `defineProvider` de `@nuxt/image/runtime` (fonction d'initialisation mémorisée qui rend le
 * fournisseur), écrit ici pour ne rien importer de `@nuxt/image` à l'exécution.
 *
 * ```ts
 * // nuxt.config.ts
 * image: {
 *   provider: 'surgeMedia',
 *   providers: { surgeMedia: { provider: '@surge-media/client/nuxt-image', options: { baseURL: 'https://media.example.com' } } },
 * }
 * ```
 */

/** Réglages du fournisseur (`options` dans `image.providers`). */
export type SurgeNuxtImageOptions = SurgeIntegrationOptions

/** Paramètres propres à SurgeMedia, en plus de ceux de Nuxt Image (`:modifiers="{ gravity: 'attention' }"`). */
export interface SurgeNuxtImageModifiers {
  /** Ancrage de `cover` : `focal` (défaut), `center`, points cardinaux, `attention`, `entropy`. */
  gravity?: TransformGravity
  /** Préréglage du serveur, à la place des autres paramètres. */
  preset?: string
}

interface NuxtImageInput {
  modifiers?: Record<string, unknown>
  [key: string]: unknown
}

interface NuxtImageProvider {
  getImage: (src: string, options: NuxtImageInput) => { url: string }
}

const FITS: readonly TransformFit[] = ['cover', 'contain', 'fill', 'inside', 'outside']
/** Paramètres de Nuxt Image traduits ou sans effet sur l'URL. */
const KNOWN_MODIFIERS = new Set(['width', 'height', 'fit', 'quality', 'format', 'background', 'gravity', 'preset'])

function numberOf(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

/** Paramètres de Nuxt Image → paramètres SurgeMedia (inconnus : ignorés avec un avertissement unique). */
export function nuxtImageModifiers(modifiers: Record<string, unknown> = {}): SurgeImageModifiers {
  const result: SurgeImageModifiers = {}
  for (const key of Object.keys(modifiers)) {
    if (!KNOWN_MODIFIERS.has(key) && modifiers[key] !== undefined) warnOnce(`Nuxt Image modifier "${key}" has no SurgeMedia equivalent: it is ignored.`)
  }
  result.width = numberOf(modifiers.width)
  result.height = numberOf(modifiers.height)
  result.quality = numberOf(modifiers.quality)
  if (typeof modifiers.fit === 'string' && modifiers.fit) {
    if ((FITS as readonly string[]).includes(modifiers.fit)) result.fit = modifiers.fit as TransformFit
    else warnOnce(`Nuxt Image fit "${modifiers.fit}" is not supported (cover, contain, fill, inside, outside): "cover" is used.`)
  }
  if (typeof modifiers.format === 'string') result.format = modifiers.format
  if (typeof modifiers.background === 'string') result.background = modifiers.background
  if (typeof modifiers.gravity === 'string') result.gravity = modifiers.gravity as TransformGravity
  if (typeof modifiers.preset === 'string') result.preset = modifiers.preset
  return result
}

function settings(options: NuxtImageInput): SurgeIntegrationOptions {
  return {
    baseURL: typeof options.baseURL === 'string' ? options.baseURL : undefined,
    widths: Array.isArray(options.widths) || options.widths === false ? options.widths as readonly number[] | false : undefined,
    format: typeof options.format === 'string' ? options.format as TransformFormat : undefined,
    maxDimension: numberOf(options.maxDimension),
  }
}

let provider: NuxtImageProvider | undefined

/** Fournisseur SurgeMedia pour Nuxt Image 2 (export par défaut attendu par `image.providers`). */
export default function surgeMediaProvider(): NuxtImageProvider {
  provider ??= {
    getImage(src, options) {
      const url = surgeIntegrationUrl(src, nuxtImageModifiers(options.modifiers), settings(options))
      return { url: url ?? unsupportedSource(src) }
    },
  }
  return provider
}

export { surgeImage } from './core'
export { placeholderColor, placeholderDataUrl, placeholderStyle } from '../ui/placeholder'
export type { SurgeImageProps, SurgeIntegrationOptions } from './core'
