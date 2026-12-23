/**
 * @surge-media/vue — composants Vue 3 de SurgeMedia : images responsives (SmImage, SmPicture), vidéos
 * (SmVideo), sons avec transcription (SmAudio), affichage selon le genre (SmMedia), vignettes (SmThumbnail), état du traitement
 * (SmProcessingStatus), galerie et visionneuse (SmGallery, SmLightbox), parcours et choix de médias (SmMediaBrowser,
 * SmFolderBreadcrumb, SmFolderActions), sélecteur et champ de formulaire (SmMediaPicker, SmMediaField), envoi de fichiers (SmUploader). Feuille de style facultative :
 * `import '@surge-media/vue/style.css'` (thème de `@surge-media/client`). La logique sans framework (textes,
 * icônes, URL, styles en ligne, états) est dans `@surge-media/client` ; les noms historiques sont réexportés.
 */
export {
  COMPONENT_MESSAGES as BUILTIN_MESSAGES,
  createTranslate,
} from '@surge-media/client'
export type {
  ComponentMessages as Messages,
  DeepPartial,
  PictureArtSource,
  Translate,
} from '@surge-media/client'
export { default as SmAudio } from './components/SmAudio.vue'
export { default as SmFolderActions } from './components/SmFolderActions.vue'
export { default as SmFolderBreadcrumb } from './components/SmFolderBreadcrumb.vue'
export { default as SmGallery } from './components/SmGallery.vue'
export { default as SmImage } from './components/SmImage.vue'
export { default as SmLightbox } from './components/SmLightbox.vue'
export { default as SmMedia } from './components/SmMedia.vue'
export { default as SmMediaBrowser } from './components/SmMediaBrowser.vue'
export { default as SmMediaField } from './components/SmMediaField.vue'
export { default as SmMediaPicker } from './components/SmMediaPicker.vue'
export { default as SmPicture } from './components/SmPicture.vue'
export { default as SmProcessingStatus } from './components/SmProcessingStatus.vue'
export { default as SmThumbnail } from './components/SmThumbnail.vue'
export { default as SmUploader } from './components/SmUploader.vue'
export { default as SmVideo } from './components/SmVideo.vue'
export { usePlaybackSignal, useViewSignal } from './composables/analytics'
export { useFolders } from './composables/folders'
export type { UseFoldersOptions, UseFoldersResult } from './composables/folders'
export { useAltText, useTransformMode } from './composables/image'
export { useMediaList } from './composables/list'
export type { UseMediaListOptions, UseMediaListResult } from './composables/list'
export { useLiveMedia, useMedia } from './composables/media'
export type { UseMediaOptions, UseMediaResult } from './composables/media'
export { useMediaSelection } from './composables/selection'
export type { UseMediaSelectionOptions, UseMediaSelectionResult } from './composables/selection'
export { useUploadQueue, useUploadRules } from './composables/upload'
export type { UseUploadQueueOptions, UseUploadQueueResult, UseUploadRulesResult } from './composables/upload'
export { createSurgeMediaContext, SURGE_MEDIA_KEY, useSurgeMedia } from './context'
export type { ProjectSettings, SurgeMediaContext, SurgeMediaDefaults, SurgeMediaOptions } from './context'
export { createSurgeMedia } from './plugin'
export type { SurgeMediaPlugin } from './plugin'
