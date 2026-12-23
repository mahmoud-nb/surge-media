import { createHash } from 'node:crypto'
import type { ApiFolder, ApiMedia, ApiMediaProcessing, ApiMediaSource, ApiMediaStreaming, ApiPreset, ApiProject, ApiTag, ApiTagRef, ApiTextTrack } from '#shared/schemas/api'
import { API_LINK_BUCKET, API_LINK_TTL, type ApiCredentialType } from '#shared/utils/api'
import { extensionForMime } from '#shared/utils/media'
import type { TokenScope } from '#shared/utils/permissions'
import type { TransformFormat, TransformPolicy } from '#shared/utils/transforms'
import { API_TAG_VIEWER, type TagColor, tagLevel, visibleTags } from '#shared/utils/tags'
import { apiProcessingStatus, VIDEO_JOB_ERROR_CODES, type VideoJobErrorCode } from '#shared/utils/video-processing'
import type { Media, MediaJob, MediaStream, MediaTextTrack, Tag } from '../../generated/prisma/client'
import { type FolderReach, shownFolderId } from '../access/reach'
import { alignedExpiry, signMediaAccess, type SignedAccess } from '../media/signing'
import { PROCESSING_INCLUDE, type ProcessingRelations, type SourceMedia, type SourceRendition, playbackSources } from '../media/sources'
import { findHlsStream } from '../media/streaming'
import { HLS_PLAYLIST_TYPE } from '../video-processing/hls'
import { TEXT_TRACK_ORDER } from '../media/tracks'
import { derivedPathTemplate, mediaPath, posterPath, renditionPath, streamMasterPath, trackPath, type UrlSource } from '../media/urls'
import { mediaPlaceholder } from '../media/placeholder'
import { hasDerivedFiles, mediaFocalPoint } from '../media/variants'
import { compareTags, type MediaTagLink, TAG_LINK_INCLUDE } from '../tags/include'
import type { PresetSummary } from '../transforms/service'

/**
 * Représentations publiques de l'API v1 (contrat : shared/schemas/api.ts) et ETag. Indépendantes de
 * l'administration : valeurs en minuscules, dates ISO, URL absolues (base de diffusion), jamais de
 * clé de stockage, d'e-mail ni d'empreinte.
 */

/**
 * Média lu pour l'API : avec ses pistes de texte (vidéos), ses rendus et sa dernière tâche de traitement
 * (phase D3 : `sources`, `processing`). Les médias renvoyés par le service (`MediaWithUploader`) ont les
 * mêmes relations.
 */
export type ApiMediaRecord = Media & { textTracks: MediaTextTrack[], tags: MediaTagLink[] } & ProcessingRelations
/** `include` Prisma des médias de l'API : toute lecture d'un média pour l'API v1 passe par lui. */
export const API_MEDIA_INCLUDE = { textTracks: TEXT_TRACK_ORDER, ...PROCESSING_INCLUDE, ...TAG_LINK_INCLUDE } as const

/** Étiquettes d'un média pour l'API v1 : jamais les confidentielles (architecture-tags.md, TG4), triées. */
export function toApiTags(links: readonly MediaTagLink[] | undefined): ApiTagRef[] {
  return visibleTags((links ?? []).map(link => link.tag), API_TAG_VIEWER).sort(compareTags).map(toApiTagRef)
}

export function toApiTagRef(tag: Tag): ApiTagRef {
  return { id: tag.id, slug: tag.slug, name: tag.name, color: tag.color as TagColor, level: tagLevel(tag) }
}

export function toApiTag(tag: Tag, mediaCount?: number): ApiTag {
  return {
    ...toApiTagRef(tag),
    ...(mediaCount === undefined ? {} : { mediaCount }),
    createdAt: tag.createdAt.toISOString(),
    updatedAt: tag.updatedAt.toISOString(),
  }
}

/** Identité qui lit une représentation : seul son type compte. */
export type CredentialViewer = { type: ApiCredentialType, delegated?: { folderId: string | null } | null }

/**
 * La référence d'origine d'un média importé (ancien chemin, ancienne URL, identifiant interne du système
 * d'origine ; .claude/architecture-import.md, IM6) ne sort que vers un identifiant de serveur : clé
 * secrète ou jeton personnel. Jamais vers un navigateur (clé publique, jeton délégué), qui ne peut ni
 * la lire, ni filtrer par elle ou par empreinte, ni la poser.
 */
export function seesSourceRef(viewer: CredentialViewer): boolean {
  return viewer.type === 'secret' || viewer.type === 'personal'
}

/** Échéance des URL signées incluses dans les réponses : ~1 h, alignée sur le quart d'heure. */
export function apiLinkExpiry(nowMs = Date.now()): number {
  return alignedExpiry(Math.floor(nowMs / 1000), API_LINK_TTL, API_LINK_BUCKET)
}

/**
 * Média v1 : URL permanentes pour un média public ; pour un média privé, URL signées (fichier et
 * sources d'une vidéo, aperçu, affiche, et gabarit des dérivés avec le droit « derived ») valables
 * jusqu'à `expires`, identiques pendant chaque quart d'heure. `viewer` : identité qui lit ; la
 * référence d'origine d'un média importé n'est montrée qu'à un identifiant de serveur (`seesSourceRef`).
 */
export function toApiMedia(media: ApiMediaRecord, base: string, expires: number, viewer: CredentialViewer | null = null): ApiMedia {
  const signed = media.visibility === 'PRIVATE'
  const signature = (access: SignedAccess) => (signed ? `?${signMediaAccess(media, access, expires)}` : '')
  const hasPreview = hasDerivedFiles(media)
  // Le droit `file` couvre l'original et ses rendus : une seule signature pour `url` et `sources`.
  const fileQuery = signature({ variant: 'original' })
  return {
    id: media.id,
    projectId: media.projectId,
    kind: media.kind.toLowerCase(),
    visibility: media.visibility.toLowerCase(),
    title: media.title,
    altText: media.altText,
    filename: media.originalName,
    mimeType: media.mimeType,
    extension: extensionForMime(media.mimeType) ?? null,
    size: media.size,
    width: media.width,
    height: media.height,
    duration: media.duration,
    version: media.version,
    folderId: shownFolderId(viewer?.delegated?.folderId, media.folderId),
    tags: toApiTags(media.tags),
    url: `${base}${mediaPath(media)}${fileQuery}`,
    sources: apiPlaybackSources(media, media.renditions, base, fileQuery),
    streaming: apiStreaming(media, media.streams, base, fileQuery),
    previewUrl: hasPreview ? `${base}${mediaPath(media, 'preview')}${signature({ variant: 'preview' })}` : null,
    urlTemplate: hasPreview ? `${base}${derivedPathTemplate(media)}${signature({ scope: 'derived' })}` : null,
    poster: media.posterKey && media.posterWidth && media.posterHeight
      ? { url: `${base}${posterPath(media)}${signature({ variant: 'full' })}`, width: media.posterWidth, height: media.posterHeight, time: media.posterTime }
      : null,
    textTracks: media.textTracks.map(track => toApiTextTrack(media, track, base, expires)),
    processing: toApiProcessing(media, media.jobs[0]),
    focalPoint: mediaFocalPoint(media),
    placeholder: mediaPlaceholder(media),
    urlExpiresAt: signed ? new Date(expires * 1000).toISOString() : null,
    sourceRef: viewer && seesSourceRef(viewer) ? media.sourceRef : null,
    createdAt: media.createdAt.toISOString(),
    updatedAt: media.updatedAt.toISOString(),
  }
}

/**
 * Sources de lecture v1 d'une vidéo ou d'un son (ordre et règle : server/lib/media/sources.ts), URL absolues ;
 * `fileQuery` : suffixe de signature de l'original (`?…`, vide sans signature), repris tel quel par
 * chaque entrée. `[]` pour une image.
 */
export function apiPlaybackSources(
  media: SourceMedia & UrlSource,
  renditions: readonly SourceRendition[],
  base: string,
  fileQuery: string,
): ApiMediaSource[] {
  return playbackSources(media, renditions, name => `${base}${name ? renditionPath(media, name) : mediaPath(media)}${fileQuery}`)
}

/**
 * Streaming adaptatif v1 d'une vidéo (phase D4) : liste principale signée comme l'original (`fileQuery`, droit
 * `file`), définitions de la plus haute à la plus basse, débit de pointe image + son. null sans paquet HLS
 * (image, vidéo courte, pas encore produit) ou sans définition lisible.
 */
export function apiStreaming(
  media: Pick<UrlSource, 'id' | 'version'>,
  streams: readonly Pick<MediaStream, 'id' | 'protocol' | 'duration' | 'variants'>[] | undefined,
  base: string,
  fileQuery: string,
): ApiMediaStreaming | null {
  const stream = findHlsStream({ streams: streams ?? [] })
  if (!stream) return null
  const audio = stream.variants.find(variant => variant.type === 'audio')
  const videos = stream.variants
    .filter(variant => variant.type === 'video' && variant.width && variant.height)
    .sort((a, b) => Math.min(b.width!, b.height!) - Math.min(a.width!, a.height!))
  if (videos.length === 0) return null
  return {
    hls: {
      url: `${base}${streamMasterPath(media)}${fileQuery}`,
      type: HLS_PLAYLIST_TYPE,
      duration: stream.duration,
      variants: videos.map(variant => ({ width: variant.width!, height: variant.height!, bandwidth: variant.bandwidth + (audio?.bandwidth ?? 0) })),
    },
  }
}

function isVideoJobErrorCode(code: string | null | undefined): code is VideoJobErrorCode {
  return (VIDEO_JOB_ERROR_CODES as readonly (string | null | undefined)[]).includes(code)
}

/**
 * Traitement v1 d'une vidéo d'après son état résumé et sa dernière tâche ; null pour un média jamais
 * traité (image, traitement désactivé). Avancement seulement pendant que la tâche tourne, code d'échec
 * seulement à l'état FAILED, jamais le détail technique (`errorDetail` : messages de ffmpeg).
 */
export function toApiProcessing(
  media: Pick<Media, 'processingState' | 'updatedAt'>,
  job: Pick<MediaJob, 'status' | 'progress' | 'errorCode' | 'updatedAt'> | undefined,
): ApiMediaProcessing | null {
  if (!media.processingState) return null
  const code = job?.errorCode
  return {
    status: apiProcessingStatus(media.processingState),
    progress: job?.status === 'RUNNING' ? job.progress : null,
    error: media.processingState === 'FAILED' && isVideoJobErrorCode(code) ? code : null,
    updatedAt: (job?.updatedAt ?? media.updatedAt).toISOString(),
  }
}

/** Piste de texte v1 : URL signée (droit `track:<piste>`) pour un média privé. */
export function toApiTextTrack(media: Media, track: MediaTextTrack, base: string, expires: number): ApiTextTrack {
  const query = media.visibility === 'PRIVATE' ? `?${signMediaAccess(media, { variant: `track:${track.id}` }, expires)}` : ''
  return {
    id: track.id,
    kind: track.kind.toLowerCase() as ApiTextTrack['kind'],
    language: track.language,
    label: track.label,
    default: track.isDefault,
    url: `${base}${trackPath(media, track.id)}${query}`,
    size: track.size,
    cueCount: track.cueCount,
    createdAt: track.createdAt.toISOString(),
  }
}

export interface ApiProjectSource {
  id: string
  name: string
  slug: string
  description: string | null
  publicListing: boolean
  componentSignal: boolean
  transformPolicy: TransformPolicy
  createdAt: Date
  updatedAt: Date
}

/** Bornes des transformations de l'installation exposées avec le projet (`useTransformSettings()`). */
export interface ApiTransformLimits {
  formats: readonly TransformFormat[]
  maxDimension: number
}

/** `signalAccepted` : l'installation compte les statistiques et accepte le signal des composants (AN-3). */
export function toApiProject(project: ApiProjectSource, scopes: readonly TokenScope[], transforms: ApiTransformLimits, signalAccepted: boolean): ApiProject {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    publicListing: project.publicListing,
    componentSignal: signalAccepted && project.componentSignal,
    transformPolicy: project.transformPolicy.toLowerCase() as ApiProject['transformPolicy'],
    transformFormats: [...transforms.formats],
    transformMaxDimension: transforms.maxDimension,
    scopes: [...scopes],
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  }
}

export function toApiPreset(preset: PresetSummary): ApiPreset {
  return { name: preset.name, transformation: preset.transformation, description: preset.description, level: preset.level }
}

export function toApiFolder(folder: { id: string, parentId: string | null, name: string, createdAt: Date, updatedAt: Date }, reach: Pick<FolderReach, 'rootId'> | null = null): ApiFolder {
  return {
    id: folder.id,
    parentId: shownFolderId(reach?.rootId, folder.parentId),
    name: folder.name,
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
  }
}

// ─── ETag ────────────────────────────────────────────────────────────────────

/** ETag faible d'une réponse calculée à partir de ses ingrédients (fonction pure). */
export function weakEtag(parts: readonly unknown[]): string {
  return `W/"${createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 27)}"`
}

/**
 * Champs d'un média lus pour son ETag : identité, version, date, visibilité, traitement (état, dernière
 * tâche), étiquettes (renommer une étiquette ne touche pas le média : sa date entre dans l'ETag), aperçu de
 * chargement (écrit sans changer la date du média : placeholder.ts).
 */
export type EtagMedia = Pick<Media, 'id' | 'version' | 'updatedAt' | 'visibility' | 'processingState' | 'placeholderVersion'>
  & { jobs: readonly Pick<MediaJob, 'id' | 'updatedAt'>[], tags?: readonly MediaTagLink[] }

/** Part « étiquettes » d'un ETag : empreinte des étiquettes visibles par l'API et de leur date. */
function tagsTag(media: EtagMedia): string {
  const tags = visibleTags((media.tags ?? []).map(link => link.tag), API_TAG_VIEWER)
  if (tags.length === 0) return ''
  const parts = tags.map(tag => `${tag.id}.${tag.updatedAt.getTime()}`).sort().join(',')
  return `-t${createHash('sha256').update(parts).digest('base64url').slice(0, 10)}`
}

/**
 * Part « traitement » d'un ETag (phase D3) : vide pour un média jamais traité, sinon l'état et la dernière
 * tâche (identifiant, date de sa dernière écriture). L'avancement n'est écrit que sur la tâche — ni
 * `Media.updatedAt` ni révision de l'espace — mais chaque écriture de la tâche (avancement, étape, essais,
 * bail) change son `updatedAt`, repris par `processing.updatedAt` : l'ETag change avec la réponse.
 */
function processingTag(media: EtagMedia): string {
  if (!media.processingState) return ''
  const job = media.jobs[0]
  return `-${media.processingState.toLowerCase()}${job ? `.${job.id}.${job.updatedAt.getTime()}` : ''}`
}

/**
 * ETag du détail d'un média : identifiant, version, date de modification, traitement, présence de l'aperçu de
 * chargement (calculé une fois par version, sans changer la date) ; pour un média privé, aussi l'échéance des
 * URL signées (une réponse 304 ne doit pas prolonger des URL expirées).
 */
export function mediaEtag(media: EtagMedia & { folderId?: string | null }, expires: number, viewer: CredentialViewer | null = null): string {
  const bucket = media.visibility === 'PRIVATE' ? `-${expires}` : ''
  const placeholder = media.placeholderVersion === media.version ? '-p' : ''
  // Jeton limité à un dossier : `folderId` d'un média de sa racine y vaut null (reach.ts).
  const root = viewer?.delegated?.folderId && viewer.delegated.folderId === media.folderId ? '-r' : ''
  return `W/"${media.id}-${media.version}-${media.updatedAt.getTime()}${placeholder}${processingTag(media)}${tagsTag(media)}${root}${bucket}"`
}

/**
 * Ingrédients d'ETag d'une page de médias dont le traitement est en attente ou en cours, ou null s'il n'y
 * en a aucun. L'ETag d'une liste vient de la révision de l'espace (304 sans requête), qui suit les
 * changements d'état du traitement mais pas son avancement : une page qui contient une tâche active reçoit
 * un ETag qui inclut aussi ces ingrédients, jamais égal à celui de la révision seule — sa revalidation
 * relit alors la page (voir server/api/v1/projects/[projectId]/media/index.get.ts).
 */
export function activeProcessingParts(items: readonly EtagMedia[]): string[] | null {
  const parts = items
    .filter(media => media.processingState === 'PENDING' || media.processingState === 'PROCESSING')
    .map(media => `${media.id}${processingTag(media)}`)
  return parts.length > 0 ? parts : null
}

/** `If-None-Match` (liste, `*`, comparaison faible) contient-il l'ETag ? */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false
  const opaque = (value: string) => value.trim().replace(/^W\//, '')
  return ifNoneMatch.split(',').some(candidate => candidate.trim() === '*' || opaque(candidate) === opaque(etag))
}
