/**
 * @surge-media/client — client TypeScript sans framework de SurgeMedia : API v1 (lectures en cache ETag,
 * clé publique ou jetons délégués renouvelés, erreurs traduites), construction des URL d'images, de
 * vidéos et de sons (transformations canoniques, srcset, `<picture>`, point d'intérêt) et envoi de fichiers (règles
 * du serveur, file d'envoi avec progression, affiche capturée). Logique des composants commune à toutes les
 * librairies (Vue, React, Svelte…) : textes fr / en, icônes, attributs et styles en ligne, états. Thème
 * facultatif : `@surge-media/client/style.css`. Côté serveur : `@surge-media/client/server` (jetons délégués, vérification des
 * webhooks).
 */
export { ANALYTICS_BATCH_SIZE, ANALYTICS_FLUSH_MS, createSurgeAnalytics, DISABLED_ANALYTICS, playedSeconds, resolveAnalyticsOptions } from './analytics'
export type { AnalyticsEnvironment, AnalyticsOptions, SignalEvent, SignalEventType, SurgeAnalytics } from './analytics'
export { buildFolderTree, flattenFolders, FOLDER_MAX_DEPTH, folderDescendants, folderMoveTargets, folderPath, folderPathLabel } from './browse/folders'
export type { FolderRow, FolderTree } from './browse/folders'
export { createFolderList } from './browse/folder-list'
export type { FolderListState, FolderListStatus, FolderListStore } from './browse/folder-list'
export { createMediaList, mergeMediaFilters } from './browse/media-list'
export type { MediaListFilters, MediaListOptions, MediaListState, MediaListStatus, MediaListStore } from './browse/media-list'
export { createMediaSelection } from './browse/selection'
export type { MediaSelection, MediaSelectionOptions, MediaSelectionState, SelectionEntry, SelectionResult, SelectionStatus } from './browse/selection'
export { createSurgeClient, normalizeBaseUrl } from './client'
export type { PosterOptions, SurgeClient, SurgeClientOptions, UploadOptions } from './client'
export { decodeDelegatedToken } from './credentials'
export type { Credential, CredentialKind, DelegatedTokenClaims, TokenProvider, TokenResult } from './credentials'
export { isSurgeApiError, parseRetryAfter, SurgeApiError } from './errors'
export type { ProblemExtensions, ProblemFieldError } from './errors'
export { formatBitrate, formatBytes, formatClock, formatDuration, formatPercent } from './format'
export type { RequestOptions } from './http'
export { CLIENT_MESSAGES, DEFAULT_LOCALE, errorMessage, resolveLocale } from './i18n'
export type { ClientMessages, ErrorCode } from './i18n'
export { isSignedTemplate, transformMode } from './policy'
export type { TransformMode } from './policy'
export { isProcessing, watchMedia } from './processing'
export type { WatchMediaOptions } from './processing'
export { DEFAULT_REFRESH_BEFORE_MS, refreshDelay } from './refresh'
export type * from './types'
export type {
  MediaCreatedEvent,
  MediaDeletedEvent,
  MediaProcessingCompletedEvent,
  MediaProcessingFailedEvent,
  MediaRestoredEvent,
  MediaTrashedEvent,
  MediaUpdatedEvent,
  OpsAlertCode,
  OpsAlertOpenedEvent,
  OpsAlertResolvedEvent,
  OpsAlertTestEvent,
  SurgeOpsEvent,
  SurgeWebhookEvent,
  SurgeWebhookEventType,
  WebhookActor,
  WebhookDeletedMedia,
  WebhookMedia,
  WebhookMediaChange,
  WebhookTestEvent,
} from './webhooks'
export {
  activeCueIndex,
  AUDIO_FRAME_STYLE,
  AUDIO_MAIN_STYLE,
  AUDIO_PLAYER_STYLE,
  audioCoverSource,
  audioCoverStyle,
  audioMessageKey,
  audioPlayable,
  audioSources,
  bindTranscript,
  cueSpeaker,
  cueText,
  initialTranscriptTrack,
  revealActiveCue,
  TRANSCRIPT_LIST_STYLE,
  TRANSCRIPT_TIME_STYLE,
  transcriptCue,
  transcriptCueStyle,
  transcriptTracks,
} from './ui/audio'
export type { TranscriptBinding, TranscriptCallbacks, TranscriptCue } from './ui/audio'
export {
  browserAccess,
  browserFolder,
  browserKinds,
  browserListFilters,
  browserRoot,
  browserTags,
  DEFAULT_BROWSER_CONTROLS,
  gridColumns,
  gridKeyTarget,
  hasActiveFilters,
  mediaDetails,
  PLAIN_LIST_STYLE,
  PUBLIC_BROWSER_ACCESS,
} from './ui/browser'
export type { BrowserAccess, BrowserControl, BrowserLayout, BrowserSelection } from './ui/browser'
export { DEV_MODE } from './ui/dev'
export { lockScroll, openModal } from './ui/dialog'
export type { ScrollRoot } from './ui/dialog'
export {
  clampIndex,
  GALLERY_BUTTON_STYLE,
  galleryListStyle,
  LIGHTBOX_LAYOUT_STYLE,
  LIGHTBOX_LOAD_AHEAD,
  LIGHTBOX_STAGE_STYLE,
  LIGHTBOX_STYLE,
  lightboxFrameStyle,
  lightboxKeyStep,
  lightboxSizes,
  mediaAlt,
  mediaName,
  preloadLightboxImage,
  SWIPE_DISTANCE,
  swipeStep,
  watchSwipe,
} from './ui/gallery'
export { COMPONENT_MESSAGES, createTranslate } from './ui/i18n'
export type { ComponentMessages, DeepPartial, Translate } from './ui/i18n'
export { ICON_SIZE, ICONS, iconSvgAttributes } from './ui/icons'
export type { IconName, IconNode } from './ui/icons'
export {
  imageErrorFrameStyle,
  imageFailedEarly,
  imagePlaceholderStyle,
  imageRequest,
  imageSource,
  imageStyle,
  nextImageStage,
  resolveAltText,
} from './ui/image'
export type { ImageFrameStyle, ImageOptions, ImageStage, ImageStyle, LoadedImage } from './ui/image'
export {
  DEFAULT_PLACEHOLDER,
  PLACEHOLDER_MODES,
  placeholderColor,
  placeholderDataUrl,
  placeholderOpaque,
  placeholderStyle,
  resolvePlaceholderMode,
} from './ui/placeholder'
export type { PlaceholderMode, PlaceholderStyle } from './ui/placeholder'
export { hasRunningUploads, pickerQuery, selectionCountText, selectionIds, selectionValue, withKnownMedia } from './ui/picker'
export type { SelectionValue } from './ui/picker'
export { pictureSources } from './ui/picture'
export type { PictureArtSource, PictureOptions, PictureSources, PictureSourceTag } from './ui/picture'
export { displaySettings, knownPresets, projectSettings } from './ui/settings'
export type { DisplayDefaults, DisplaySettings, ProjectSettings } from './ui/settings'
export { PROCESSING_ICONS, processingAnnouncementKey, processingProgress, processingReason, processingVisible } from './ui/status'
export { cssText, VISUALLY_HIDDEN } from './ui/styles'
export {
  kindIcon,
  kindLabelKey,
  thumbnailBadge,
  thumbnailFrameStyle,
  thumbnailIconSizes,
  thumbnailImageStyle,
  thumbnailSource,
} from './ui/thumbnail'
export type { ThumbnailFit, ThumbnailOptions } from './ui/thumbnail'
export {
  awaitingUploads,
  canCancelUpload,
  canRemoveUpload,
  canRetryUpload,
  PERMANENT_UPLOAD_ERRORS,
  previewableUpload,
  sentUploads,
  showsUploadError,
  showsVisibilityChoice,
  takeSettledUploads,
  uploaderAccept,
  uploaderFields,
  uploaderKinds,
  uploadHelpLines,
  uploadStatusText,
} from './ui/uploader'
export type { SettledUploads, UploaderFieldOptions, UploadHelpLine } from './ui/uploader'
export { attachHlsStreaming, HLS_MIME_TYPE, streamingEnvironment, streamingPlayback, streamingUrl } from './ui/streaming'
export type { AttachStreamingOptions, HlsConstructor, HlsInstance, HlsLoader, StreamingEnvironment, StreamingHandle, StreamingMode, StreamingPlayback } from './ui/streaming'
export {
  heldVideoDelay,
  prefersReducedMotion,
  VIDEO_EMPTY_POSTER_STYLE,
  VIDEO_FRAME_STYLE,
  VIDEO_LAYER_STYLE,
  VIDEO_PLAYER_STYLE,
  VIDEO_RETRY_LIMIT,
  videoEmptyStyle,
  videoLabel,
  videoMessageKey,
  videoPoster,
  videoSize,
  whenNearViewport,
} from './ui/video'
export type { VideoPosterOptions } from './ui/video'
export { fileExtension, possibleTypes, typeLabels, UPLOAD_FILE_TYPES } from './upload/file-types'
export { createUploadQueue } from './upload/queue'
export type { UploadItem, UploadQueue, UploadQueueOptions, UploadStatus } from './upload/queue'
export type { UploadProgress } from './upload/request'
export {
  acceptAttribute,
  acceptedExtensions,
  checkFile,
  fileKind,
  matchFileType,
  maxSizeFor,
  rulesTypes,
  uploadKinds,
} from './upload/rules'
export type { FileLike } from './upload/rules'
export { canCaptureVideoFrame, captureVideoFrame } from './upload/video-frame'
export type { CapturedFrame } from './upload/video-frame'
export { surgeImage } from './integrations/core'
export type { SurgeImageProps } from './integrations/core'
export { focalObjectPosition, focusPosition, objectPosition } from './urls/focal'
export { imageSourceSet, parseAspect } from './urls/image-sources'
export type { ImageSourceRequest, ImageSourceSet, ImageTransform } from './urls/image-sources'
export { FORMAT_MIME_TYPES, mediaUrl, posterUrl, PRESET_NAME_PATTERN, requestSegment } from './urls/media-url'
export type { MediaUrlOptions } from './urls/media-url'
export { ALL_FORMATS, imageFormat, pictureFormats } from './urls/picture'
export {
  BUILTIN_PRESETS,
  DEFAULT_DENSITIES,
  DEFAULT_WIDTHS,
  densityCandidates,
  derivedSourceSize,
  presetCandidates,
  srcsetAttribute,
  widthCandidates,
} from './urls/srcset'
export type { DensitySrcsetOptions, SrcsetCandidate, WidthSrcsetOptions } from './urls/srcset'
export { buildTransform, DEFAULT_MAX_DIMENSION, outputSize, parseTransform, transformSegment } from './urls/transform'
export type {
  TransformFit,
  TransformFlip,
  TransformGravity,
  TransformOptions,
  TransformRegion,
  TransformRotation,
} from './urls/transform'
