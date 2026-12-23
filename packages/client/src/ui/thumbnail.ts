import { transformMode } from '../policy'
import type { Media, MediaKind } from '../types'
import { focusPosition } from '../urls/focal'
import { type ImageSourceSet, imageSourceSet } from '../urls/image-sources'
import { imageFormat } from '../urls/picture'
import { DEFAULT_WIDTHS } from '../urls/srcset'
import type { IconName } from './icons'
import type { DisplaySettings } from './settings'

/**
 * Logique d'une vignette carrée (galeries, sélecteurs) sans framework : image recadrée sur le point
 * d'intérêt, affiche d'une vidéo ou pochette d'un son, icône et nom du genre, tailles des icônes, styles en ligne.
 */

/** Image entière dans la vignette (`contain`) ou recadrée pour la remplir (`cover`). */
export type ThumbnailFit = 'cover' | 'contain'

export interface ThumbnailOptions {
  fit?: ThumbnailFit
  /** Vignette à la largeur de son conteneur ; `size` est alors sa largeur minimale. */
  fluid?: boolean
  /** Chargement différé : le navigateur qui le sait choisit l'image d'après la place réelle (`sizes="auto"`). */
  lazy?: boolean
}

/**
 * Image d'une vignette de `size` pixels CSS : recadrée par le serveur ; quand seuls les préréglages sont
 * permis, l'aperçu (480 px) recadré par le navigateur.
 */
export function thumbnailSource(media: Media, size: number, display: DisplaySettings, options: ThumbnailOptions = {}): ImageSourceSet {
  const mode = transformMode(display.policy, media)
  const request = {
    media,
    format: imageFormat(display.formats, display.imageFormat),
    mode,
    maxDimension: display.maxDimension,
    presets: display.presets,
    ...(options.fit === 'contain' ? { fit: 'inside' as const } : {}),
  }
  if (mode === 'presets') return imageSourceSet({ ...request, width: size, height: size, preset: 'preview' })
  if (!options.fluid) return imageSourceSet({ ...request, width: size, height: size })
  return imageSourceSet({ ...request, aspect: 1, widths: fluidWidths(size, display.widths ?? DEFAULT_WIDTHS), sizes: fluidSizes(size, options.lazy) })
}

/**
 * Largeur affichée d'une vignette fluide dans une grille : une seule colonne sous deux fois la taille minimale, sinon
 * une fois et demie cette taille au plus.
 */
function fluidSizes(size: number, lazy = false): string {
  return `${lazy ? 'auto, ' : ''}(max-width: ${size * 2}px) 100vw, ${Math.round(size * 1.5)}px`
}

/** Largeurs utiles à une vignette fluide, jusqu'aux écrans de densité 3. */
function fluidWidths(size: number, widths: readonly number[]): number[] {
  const useful = widths.filter(width => width >= size && width <= size * 4.5)
  return useful.length > 0 ? useful : [size, size * 2, size * 3]
}

const KIND_ICONS: Readonly<Record<MediaKind, IconName>> = { image: 'image', video: 'film', audio: 'audio-lines' }

/** Icône du genre (vignette sans image ; pastille d'un son avec pochette) ; genre inconnu : fichier. */
export function kindIcon(kind: MediaKind): IconName {
  return Object.hasOwn(KIND_ICONS, kind) ? KIND_ICONS[kind] : 'file'
}

/** Clé du texte du genre (`thumbnail.kinds.*`), nom accessible d'une vignette sans image ni texte alternatif. */
export function kindLabelKey(kind: MediaKind): string {
  return `thumbnail.kinds.${Object.hasOwn(KIND_ICONS, kind) ? kind : 'other'}`
}

/**
 * Pastille d'une vignette avec image : lecture pour une vidéo, ondes pour un son (le genre se voit malgré la
 * pochette) ; aucune pour une image.
 */
export function thumbnailBadge(kind: MediaKind): IconName | null {
  return kind === 'video' ? 'play' : kind === 'audio' ? 'audio-lines' : null
}

/** Tailles des icônes d'une vignette de `size` pixels : genre (sans image) et pastille (vidéo, son). */
export function thumbnailIconSizes(size: number): { kind: number, play: number } {
  return { kind: Math.max(16, Math.round(size / 4)), play: Math.max(12, Math.round(size / 8)) }
}

/** Cadre carré d'une vignette : `size` pixels de côté, ou toute la largeur du conteneur (`fluid`). */
export function thumbnailFrameStyle(size: number, fluid = false) {
  return {
    position: 'relative',
    // Une vignette de grille est un bloc : en ligne, l'interligne ajouterait quelques pixels sous elle.
    display: fluid ? 'flex' : 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    ...(fluid ? { width: '100%', aspectRatio: '1' } : { width: `${size}px`, height: `${size}px` }),
    flex: 'none',
  } as const
}

/** Image d'une vignette : recadrée sur le point d'intérêt (celui du média, appliqué à l'affiche ou à la pochette). */
export function thumbnailImageStyle(media: Pick<Media, 'kind' | 'width' | 'height' | 'focalPoint' | 'poster'>, fit: ThumbnailFit = 'cover') {
  if (fit === 'contain') return { width: '100%', height: '100%', objectFit: 'contain' } as const
  const framed = media.kind !== 'image' && media.poster ? { ...media.poster, focalPoint: media.focalPoint } : media
  return { width: '100%', height: '100%', objectFit: 'cover', objectPosition: focusPosition(framed, 1) } as const
}
