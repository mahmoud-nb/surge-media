import type { ComponentDoc } from './schema'
import smImage from './sm-image'
import smPicture from './sm-picture'

/**
 * Fiches par page (§ 6.1). PG-2 : les composants d'image ; les autres pages (vidéos, audio, envoi…) passent à
 * l'atelier en PG-3.
 */
export const DOCS: Readonly<Record<string, ComponentDoc>> = {
  [smImage.slug]: smImage,
  [smPicture.slug]: smPicture,
}

export const PAGE_COMPONENTS = {
  images: [smImage.slug, smPicture.slug],
} as const

export type WorkbenchPage = keyof typeof PAGE_COMPONENTS
