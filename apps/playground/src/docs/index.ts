import type { ComponentDoc } from './schema'
import smAudio from './sm-audio'
import smGallery from './sm-gallery'
import smImage from './sm-image'
import smLightbox from './sm-lightbox'
import smMedia from './sm-media'
import smMediaBrowser from './sm-media-browser'
import smMediaField from './sm-media-field'
import smMediaPicker from './sm-media-picker'
import smPicture from './sm-picture'
import smProcessingStatus from './sm-processing-status'
import smThumbnail from './sm-thumbnail'
import smUploader from './sm-uploader'
import smVideo from './sm-video'

/** Fiches par composant (§ 4.4), dans l'ordre de la navigation. */
export const DOCS: Readonly<Record<string, ComponentDoc>> = Object.fromEntries(
  [smImage, smPicture, smVideo, smAudio, smMedia, smThumbnail, smProcessingStatus, smGallery, smLightbox, smMediaBrowser, smMediaPicker, smMediaField, smUploader].map(doc => [doc.slug, doc]),
)

/** Composants de chaque page (§ 6.1) ; le premier est montré par défaut. */
export const PAGE_COMPONENTS = {
  images: [smImage.slug, smPicture.slug],
  videos: [smVideo.slug],
  audio: [smAudio.slug],
  media: [smMedia.slug, smThumbnail.slug, smProcessingStatus.slug],
  browse: [smGallery.slug, smLightbox.slug, smMediaBrowser.slug, smMediaPicker.slug, smMediaField.slug],
  upload: [smUploader.slug],
} as const

export type WorkbenchPage = keyof typeof PAGE_COMPONENTS

/**
 * Recette « Médias privés » : l'atelier de SmImage sur les images privées, lues avec des jetons délégués (URL signées,
 * renouvelées par le client avant expiration) ; le code montré ajoute la route du serveur de jetons.
 */
export const PRIVATE_IMAGE_DOC: ComponentDoc = {
  ...smImage,
  credential: 'delegated',
  media: { kind: 'image', prop: 'media', visibility: 'private' },
}
