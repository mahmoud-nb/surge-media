import { thumbHashToDataURL } from 'thumbhash'
import type { Media, MediaPlaceholder } from '../types'
import { focusPosition } from '../urls/focal'

/**
 * Aperçus pendant le chargement (core 0.3.0, champ `placeholder` de l'API v1) : couleur moyenne ou ThumbHash
 * décodée, en fond de l'image tant qu'elle n'est pas chargée. Purement décoratifs : rien n'est annoncé aux
 * lecteurs d'écran. Isomorphe (navigateur, Node.js, edge) : le décodage est du JavaScript pur, utilisable en rendu
 * serveur.
 */

/**
 * Aperçu affiché : `color` (fond uni, une trentaine d'octets dans le HTML, par défaut), `thumbhash` (image floue,
 * 6 Kio environ par image dans le HTML), `none` (aucun).
 */
export type PlaceholderMode = 'color' | 'thumbhash' | 'none'

export const PLACEHOLDER_MODES: readonly PlaceholderMode[] = ['color', 'thumbhash', 'none']
export const DEFAULT_PLACEHOLDER: PlaceholderMode = 'color'

/** Média vu par les aides : `placeholder` est absent des réponses d'un serveur antérieur à la 0.3.0. */
type PlaceholderSource = { placeholder?: MediaPlaceholder | null }

const HEX_COLOR = /^[0-9a-f]{6}$/i
/** Décodages gardés en mémoire (une liste de médias réaffichée ne décode pas deux fois). */
const DATA_URL_CACHE_SIZE = 256
const dataUrls = new Map<string, string | null>()

function placeholderOf(media: PlaceholderSource): MediaPlaceholder | null {
  const value = media.placeholder
  return value && typeof value.thumbhash === 'string' && value.thumbhash ? value : null
}

/** Couleur moyenne du média (`#rrggbb`), ou null : pas d'aperçu, ou image transparente (fond jamais coloré). */
export function placeholderColor(media: PlaceholderSource): string | null {
  const color = placeholderOf(media)?.color
  return color && HEX_COLOR.test(color) ? `#${color.toLowerCase()}` : null
}

/** L'image est-elle opaque ? Seul un aperçu avec couleur le dit (une image transparente n'a pas de couleur). */
export function placeholderOpaque(media: PlaceholderSource): boolean {
  return placeholderColor(media) !== null
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * ThumbHash du média décodée en image PNG (`data:image/png;base64,…`, 32 px au plus, non compressée : 6 Kio
 * environ), ou null sans aperçu ou pour une valeur illisible. Pour `blurDataURL` / `placeholder` de Next.js,
 * `placeholder` de Nuxt Image. Résultat mis en cache par valeur.
 */
export function placeholderDataUrl(media: PlaceholderSource): string | null {
  const hash = placeholderOf(media)?.thumbhash
  if (!hash) return null
  if (dataUrls.has(hash)) return dataUrls.get(hash)!
  let url: string | null
  try {
    url = thumbHashToDataURL(decodeBase64(hash))
  }
  catch {
    url = null
  }
  if (dataUrls.size >= DATA_URL_CACHE_SIZE) dataUrls.delete(dataUrls.keys().next().value!)
  dataUrls.set(hash, url)
  return url
}

/** Style en ligne de l'aperçu (objet camelCase pour Vue et React ; texte avec `cssText`). */
export type PlaceholderStyle = {
  backgroundColor?: string
  backgroundImage?: string
  backgroundSize?: 'cover'
  backgroundPosition?: string
  backgroundRepeat?: 'no-repeat'
}

/**
 * Fond d'aperçu d'une image : couleur (`color`) ou ThumbHash étirée sur le cadre et centrée sur le point d'intérêt
 * (`thumbhash`, comme le recadrage) ; `{}` pour `none` ou sans aperçu. Une image transparente n'a jamais de
 * couleur ; sa ThumbHash garde la transparence. À retirer une fois l'image chargée (les composants le font).
 * `aspect` : rapport du cadre recadré (`aspect` d'une image, 1 pour une vignette).
 */
export function placeholderStyle(
  media: PlaceholderSource & Pick<Media, 'width' | 'height' | 'focalPoint'>,
  mode: PlaceholderMode = DEFAULT_PLACEHOLDER,
  options: { aspect?: number | null } = {},
): PlaceholderStyle {
  if (mode === 'none') return {}
  if (mode === 'thumbhash') {
    const url = placeholderDataUrl(media)
    if (url) {
      return {
        backgroundImage: `url("${url}")`,
        backgroundSize: 'cover',
        backgroundPosition: focusPosition(media, options.aspect ?? null),
        backgroundRepeat: 'no-repeat',
      }
    }
  }
  const color = placeholderColor(media)
  return color ? { backgroundColor: color } : {}
}

/** Mode effectif : celui du composant, sinon le réglage global, sinon `color`. Une valeur inconnue vaut `color`. */
export function resolvePlaceholderMode(...modes: (string | null | undefined)[]): PlaceholderMode {
  for (const mode of modes) {
    if (mode !== undefined && mode !== null) return (PLACEHOLDER_MODES as readonly string[]).includes(mode) ? mode as PlaceholderMode : DEFAULT_PLACEHOLDER
  }
  return DEFAULT_PLACEHOLDER
}
