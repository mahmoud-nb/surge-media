import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import type { MediaListQuery, MediaMetadataInput, MediaServedFilter } from '#shared/schemas/media'
import { ANALYTICS_DORMANT_DAYS, hourKey } from '#shared/utils/analytics'
import { MEDIA_PAGE_SIZE } from '#shared/schemas/media'
import { ACCEPTED_MEDIA_TYPES, acceptedMimeTypes, CONVERTED_MIME_TYPES, extensionForMime, mediaKindForMime, type MediaKind, possibleMimeTypes, POSTER_KINDS } from '#shared/utils/media'
import { AUDIO_PREPARATIONS, audioMetadata, audioRenditionUseful, isConvertedAudioContainer } from '#shared/utils/audio'
import { mediaSearchColumns, normalizeSearchText } from '#shared/utils/search'
import { sameFocalPoint } from '#shared/utils/transforms'
import { isConvertedContainer, type VideoHdrTransfer, type VideoMetadata, videoMetadata, type VideoRewrite, VIDEO_REWRITES } from '#shared/utils/video'
import type { TagViewer } from '#shared/utils/tags'
import { type MediaChangeField, SYSTEM_ACTOR, type WebhookActor } from '#shared/utils/webhooks'
import {
  BACKFILL_PRIORITY,
  IMPORT_PRIORITY,
  isProcessedKind,
  isRenditionName,
  isStreamProtocol,
  type ProcessingStateValue,
  RENDITION_FORMATS,
  RENDITION_NAMES,
  type RenditionName,
  type StreamProtocol,
} from '#shared/utils/video-processing'
import type { AccessToken, Media, MediaJob, MediaRendition, MediaStream, MediaTextTrack, Prisma } from '../../generated/prisma/client'
import type { Space } from '../../utils/access'
import { folderWhere, requireFolderInSpace } from '../folders/service'
import { useMediaStorage } from '../storage'
import { type MediaTagLink, TAG_LINK_INCLUDE } from '../tags/include'
import { applyMediaTags, carriedTags, type MediaTagsPlan, mediaTagViews, replaceMediaTagLinks, resolveTagSlugGroups, tagGroupsFilterWhere } from '../tags/service'
import { emitMediaEvents } from '../webhooks/emit'
import { probedAudioMetadata, renditionDuration } from '../video-processing/audio-plan'
import type { AudioFileProbe, ProbeResult } from '../video-processing/ffprobe'
import { HLS_PLAYLIST_TYPE, parseStreamVariants, type StreamVariant, streamingRungs } from '../video-processing/hls'
import { findHlsStream } from './streaming'
import {
  cancelActiveJobs,
  catchUpJobs,
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  type FailOutcome,
  JOB_TRANSACTION,
  type JobFailure,
  type JobLease,
  JobLost,
  LEASE_EXPIRED_DETAIL,
  jobPriority,
  type JobResult,
  type MediaStateWrite,
  processingDetail,
  reapExpiredLeases,
  type ReapedJob,
  releaseJob,
  renewLease,
  resultData,
} from '../video-processing/jobs'
import { notifyJobQueued } from '../video-processing/runner'
import { useVideoProcessingSettings } from '../video-processing/settings'
import { videoProcessingActive } from '../video-processing/status'
import { mediaChanged } from './cache'
import { mediaError } from './errors'
import { handlerFor, type InspectedMedia, MediaTypeChange } from './handlers'
import { imageHandler, normalizePoster } from './handlers/image'
import type { PreparedMedia } from './handlers/types'
import { originalKey, posterKey, renditionKey, streamPrefix, variantPrefix } from './keys'
import { sniffMimeType } from './sniff'
import { mediaSpacesWhere, type ReadableSpaces, spaceMediaCounts, tagSpacesWhere, toSpaceSummaries } from './spaces'
import { runProcessing } from './processing'
import { PROCESSING_INCLUDE, type ProcessingRelations, playbackSources } from './sources'
import { type ReceivedUpload, temporaryCopy } from './upload'
import { copyTextTracks, TEXT_TRACK_ORDER } from './tracks'
import { adminMediaPaths, type AdminMediaPaths } from './urls'
import { mediaPlaceholder } from './placeholder'
import { hasDerivedFiles, mediaFocalPoint, pregenerateVariants } from './variants'
import { log } from '../log'
import { withSpan } from '../tracing'

/**
 * Logique métier des médias. Indépendante du stockage physique (MediaStorage) et du genre
 * de média (gestionnaires) : les API d'administration, l'API publique (phase B) et la
 * diffusion passent toutes par ce module.
 *
 * Chaque média appartient à un seul espace : un projet, ou la bibliothèque de l'organisation
 * (projectId null), et à 0 ou 1 dossier de cet espace (vérifié ici à chaque affectation). Les
 * contrôles d'accès sont faits par les routes (server/utils/access.ts).
 *
 * Toute écriture passe par `mediaChanged` (cache de diffusion invalidé, révision de l'espace
 * incrémentée pour les ETag de l'API) et tient à jour les colonnes de recherche normalisées. Les
 * analyses de fichiers passent par la file bornée des traitements ; un fichier peut être **préparé**
 * avant d'être stocké (vidéos : index en tête, métadonnées d'origine retirées) ; l'aperçu d'un nouveau
 * fichier est pré-généré en tâche de fond. La version (dans toutes les URL) change avec le fichier et avec
 * le point d'intérêt : un cache ne sert jamais un fichier ou un recadrage périmé.
 *
 * Traitement des vidéos par ffmpeg (phase D3, architecture § 31 à § 34) : quand il est actif, chaque
 * nouveau fichier vidéo reçoit sa tâche **dans la même écriture** que lui (envoi, remplacement,
 * « Optimiser ») et `processingState` résume la dernière tâche. Une tâche vise un **fichier**
 * (`MediaJob.sourceKey`), pas une version : un changement de version sans nouveau fichier (affiche, point
 * d'intérêt) ne la touche pas ; un nouveau fichier l'annule et supprime les rendus de l'ancien. Les
 * écritures du processus de travail (analyse d'un format converti, réécriture sans perte, rendu, affiche,
 * état) passent aussi par ici, dans des transactions qui commencent par renouveler le bail de la tâche
 * (video-processing/jobs.ts) puis vérifient que le fichier est toujours le sien : sinon le résultat est
 * jeté.
 */

/**
 * Relations lues pour les listes de l'administration : auteur de l'envoi et étiquettes (deux lectures
 * groupées par page, jamais une par média).
 */
const MEDIA_LIST_INCLUDE = {
  uploadedBy: { select: { id: true, name: true, email: true } },
  uploadedByToken: { select: { id: true, name: true, type: true, prefix: true } },
  ...TAG_LINK_INCLUDE,
} as const
/**
 * Relations d'un média complet (fiche, réponse de chaque écriture) : en plus, ses pistes de texte, ses
 * rendus et sa dernière tâche (phase D3) — jamais dans les listes, une jointure par média affiché.
 */
const MEDIA_INCLUDE = {
  ...MEDIA_LIST_INCLUDE,
  textTracks: TEXT_TRACK_ORDER,
  ...PROCESSING_INCLUDE,
} as const
/** Média d'une liste de l'administration (`listMedia`). */
export type MediaListRecord = Media & {
  uploadedBy: { id: string, name: string | null, email: string } | null
  uploadedByToken: { id: string, name: string, type: AccessToken['type'], prefix: string } | null
  /** Étiquettes du média (architecture-tags.md), confidentielles comprises : filtrées à la sérialisation. */
  tags: MediaTagLink[]
}
/** Média complet (`MEDIA_INCLUDE`). */
export type MediaWithUploader = MediaListRecord & ProcessingRelations & {
  /** Pistes de texte d'une vidéo (phase D2), dans leur ordre d'ajout. */
  textTracks: MediaTextTrack[]
}

/**
 * Provenance d'un nouveau média : compte (session ou propriétaire d'un jeton personnel), identifiant
 * d'API (émetteur pour un jeton délégué) et sujet final déclaré par l'application cliente.
 */
export interface MediaProvenance {
  userId: string | null
  tokenId?: string | null
  subject?: string | null
  /**
   * Référence d'origine d'un média importé (déjà normalisée, `normalizeSourceRef`) : seulement à la
   * création par l'API v1 (`createMedia`) ; une copie ne la reprend jamais.
   */
  sourceRef?: string | null
}

/**
 * Options d'analyse d'un fichier reçu : types restreints (contrainte d'un jeton délégué) ; limite de taille du
 * type définitif (règles de la réception : un MP4 ou un WebM, vidéo ou son, n'est classé qu'après l'analyse).
 */
export interface UploadOptions {
  acceptedTypes?: readonly string[]
  maxSizeFor?: (mimeType: string) => number
}

export interface CreateMediaOptions extends UploadOptions {
  /** Étiquettes déjà vérifiées (`resolveTags`), posées avant la notification des webhooks. */
  tagIds?: readonly string[]
  /** Identifiant réservé (`newMediaId`, envoi reprenable) : une seconde création lève une violation d'unicité. */
  id?: string
}

/** Auteur d'une création (webhooks, `data.actor`) d'après sa provenance : identifiant d'API, sinon compte. */
export function provenanceActor(provenance: MediaProvenance): WebhookActor {
  if (provenance.tokenId) return provenance.subject ? { type: 'credential', id: provenance.tokenId, subject: provenance.subject } : { type: 'credential', id: provenance.tokenId }
  return provenance.userId ? { type: 'user', id: provenance.userId } : SYSTEM_ACTOR
}

/** Champs changés par un nouveau fichier : l'affiche aussi quand la pochette d'un son l'a posée. */
function fileChanges(before: Pick<Media, 'posterKey'>, after: Pick<Media, 'posterKey'>): MediaChangeField[] {
  return after.posterKey !== before.posterKey ? ['file', 'poster'] : ['file']
}

/** `media.updated` d'un média, avec les champs changés (aucun : rien). */
async function emitUpdated(media: Pick<Media, 'id' | 'projectId'>, changes: readonly MediaChangeField[], actor: WebhookActor): Promise<void> {
  if (changes.length === 0) return
  await emitMediaEvents([{ type: 'media.updated', mediaId: media.id, projectId: media.projectId, actor, changes }])
}

function provenanceData(provenance: MediaProvenance) {
  return {
    uploadedById: provenance.userId,
    uploadedByTokenId: provenance.tokenId ?? null,
    uploadSubject: provenance.subject ?? null,
  }
}

// ─── Représentation API ──────────────────────────────────────────────────────

/**
 * Représentation pour l'administration (chemins relatifs, signés si privé ou en corbeille). `viewer` :
 * qui la lit (les étiquettes confidentielles ne sont montrées qu'à la permission `tags:confidential`).
 */
export function toMediaSummary(media: MediaListRecord, viewer: TagViewer) {
  return summaryFields(media, adminMediaPaths(media, hasDerivedFiles(media)), viewer)
}

/** Résumés de médias désignés par leur identifiant (statistiques : médias les plus servis) ; absents ignorés. */
export async function mediaSummariesByIds(ids: readonly string[], viewer: TagViewer) {
  if (ids.length === 0) return []
  const prisma = await usePrisma()
  const rows = await prisma.media.findMany({ where: { id: { in: [...ids] } }, include: MEDIA_LIST_INCLUDE })
  return rows.map(row => toMediaSummary(row, viewer))
}

/** Champs de la représentation résumée, chemins déjà calculés (une seule signature par réponse). */
function summaryFields(media: MediaListRecord, paths: AdminMediaPaths, viewer: TagViewer) {
  return {
    id: media.id,
    projectId: media.projectId,
    folderId: media.folderId,
    kind: media.kind,
    visibility: media.visibility,
    originalName: media.originalName,
    title: media.title,
    altText: media.altText,
    mimeType: media.mimeType,
    extension: extensionForMime(media.mimeType) ?? null,
    size: media.size,
    width: media.width,
    height: media.height,
    duration: media.duration,
    version: media.version,
    /** État du traitement d'une vidéo (phase D3) : PENDING, PROCESSING, READY, FAILED ; null = non concerné. */
    processingState: media.processingState,
    /** Point d'intérêt (fractions 0 à 1 de l'image orientée), null = centre. */
    focalPoint: mediaFocalPoint(media),
    /** Aperçu de chargement (ThumbHash, couleur `rrggbb` ou null) de la version courante ; null tant qu'il n'est pas calculé. */
    placeholder: mediaPlaceholder(media),
    /** Chemins de diffusion ; signés (droit « admin ») pour un média privé, dans la corbeille ou retenu (urls.ts). */
    url: paths.url,
    previewUrl: paths.previewUrl,
    /** Image d'affiche d'une vidéo (source de l'aperçu et des dérivés) ; `url` : image entière en JPEG. */
    poster: media.posterKey && media.posterWidth && media.posterHeight
      ? { url: paths.posterUrl, width: media.posterWidth, height: media.posterHeight, time: media.posterTime }
      : null,
    /** Étiquettes visibles par le lecteur (globales d'abord, puis par nom). */
    tags: mediaTagViews(media.tags, viewer),
    uploadedBy: media.uploadedBy,
    /** Identifiant d'API ayant envoyé le média (null : interface, ou identifiant supprimé depuis). */
    uploadedByToken: media.uploadedByToken,
    uploadSubject: media.uploadSubject,
    createdAt: media.createdAt,
    updatedAt: media.updatedAt,
    deletedAt: media.deletedAt,
  }
}

/**
 * Traitement d'une vidéo pour l'administration (fiche, GET …/processing) : sa dernière tâche (sources.ts,
 * `PROCESSING_INCLUDE`), selon l'état et non la seule présence d'une tâche — un fichier remplacé pendant
 * que le traitement est inactif remet l'état à null mais garde la tâche terminée de l'ancien fichier.
 * null : jamais traitée (ou image), comme `processing` de l'API v1.
 */
export function mediaProcessingDetail(media: Pick<Media, 'processingState'> & { jobs: readonly MediaJob[] }) {
  return media.processingState ? processingDetail(media.jobs[0] ?? null) : null
}

/**
 * Représentation complète (fiche). Vidéo (phase D3) : `processing` = dernière tâche (détail de l'erreur
 * déjà assaini, jamais de chemin) ; `renditions` dans l'ordre de `sources` (noms inconnus ignorés) ;
 * `sources` = liste prête pour `<video><source>` (server/lib/media/sources.ts). Leurs liens sont signés
 * comme l'original (« admin » si privé, en corbeille ou retenu).
 */
export function toMediaDetail(media: MediaWithUploader, viewer: TagViewer) {
  const renditions = RENDITION_NAMES.flatMap(name => media.renditions.filter(rendition => rendition.name === name).map(rendition => ({ ...rendition, name })))
  const paths = adminMediaPaths(media, hasDerivedFiles(media), media.textTracks.map(track => track.id), renditions.map(rendition => rendition.name))
  const renditionUrl = (name: RenditionName) => paths.renditions[name]!
  return {
    ...summaryFields(media, paths, viewer),
    checksum: media.checksum,
    metadata: media.metadata,
    duplicatedFromId: media.duplicatedFromId,
    /** Référence d'origine d'un média importé (ancien chemin, ancienne URL…), null sinon. */
    sourceRef: media.sourceRef,
    /** Pistes de texte d'une vidéo ; `url` signée (droit « admin ») si le média est privé ou dans la corbeille. */
    textTracks: media.textTracks.map((track, index) => ({
      id: track.id,
      kind: track.kind,
      language: track.language,
      label: track.label,
      isDefault: track.isDefault,
      size: track.size,
      cueCount: track.cueCount,
      sourceFormat: track.sourceFormat,
      url: paths.trackUrls[index]!,
      createdAt: track.createdAt,
    })),
    /** Dernière tâche de traitement d'une vidéo (phase D3), null : jamais traitée (ou image). */
    processing: mediaProcessingDetail(media),
    /** Rendus produits par ffmpeg (AV1 puis H.264). */
    renditions: renditions.map(rendition => ({
      name: rendition.name,
      container: rendition.container,
      mimeType: rendition.mimeType,
      codecs: rendition.codecs,
      width: rendition.width,
      height: rendition.height,
      duration: rendition.duration,
      bitrate: rendition.bitrate,
      size: rendition.size,
      url: renditionUrl(rendition.name),
    })),
    /** Sources du lecteur, par ordre de préférence ; [] : image, ou format converti sans rendu (pas encore lisible). */
    sources: playbackSources(media, renditions, name => name ? renditionUrl(name) : paths.url),
    /** Streaming adaptatif (phase D4), null sans paquet : liste principale signée comme l'original, définitions et son. */
    streaming: streamingDetail(media, paths.streamUrl),
  }
}

/**
 * Paquet de streaming d'une vidéo pour la fiche (phase D4) : liste principale (lien de l'administration),
 * durée, date, taille totale, puis chaque fichier (définitions de la plus haute à la plus basse, son en
 * dernier) avec ses dimensions, codecs, débits et taille. null sans paquet HLS.
 */
function streamingDetail(media: Pick<MediaWithUploader, 'streams'>, url: string) {
  const row = media.streams.find(stream => stream.protocol === 'hls')
  const stream = row ? findHlsStream({ streams: [row] }) : null
  if (!row || !stream) return null
  return {
    url,
    duration: stream.duration,
    segmentDuration: row.segmentDuration,
    createdAt: row.createdAt,
    size: stream.variants.reduce((sum, variant) => sum + variant.size, 0),
    variants: stream.variants.map(variant => ({
      name: variant.name,
      type: variant.type,
      width: variant.width,
      height: variant.height,
      frameRate: variant.frameRate,
      codecs: variant.codecs,
      bandwidth: variant.bandwidth,
      averageBandwidth: variant.averageBandwidth,
      segments: variant.segments,
      size: variant.size,
    })),
  }
}

// ─── Lecture ─────────────────────────────────────────────────────────────────

/** Média par identifiant (corbeille comprise), ou null. */
export async function findMedia(id: string): Promise<MediaWithUploader | null> {
  const prisma = await usePrisma()
  return prisma.media.findUnique({ where: { id }, include: MEDIA_INCLUDE })
}

async function findMediaOrFail(id: string): Promise<MediaWithUploader> {
  const media = await findMedia(id)
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Media not found' })
  return media
}

/** Valeur de Media.projectId pour un espace. */
function projectIdOf(space: Space): string | null {
  return space.type === 'project' ? space.id : null
}

const SORTS: Record<MediaListQuery['sort'], Prisma.MediaOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  name: [{ originalName: 'asc' }, { id: 'asc' }],
  size: [{ size: 'desc' }, { id: 'desc' }],
}

/**
 * Médias d'un espace ; l'espace est toujours imposé par le serveur, les filtres s'y ajoutent.
 * Médias actifs : ceux du dossier demandé (racine par défaut), sous-dossiers compris si
 * `recursive` ; corbeille : tout l'espace. Étiquettes (architecture-tags.md, TG3) : aucune demandée =
 * aucun filtre ; plusieurs = au moins une (`match=any`, défaut) ou toutes ; slugs inconnus ou
 * invisibles pour le lecteur ignorés, comme les autres filtres invalides de l'administration.
 */
export async function listMedia(space: Space, query: MediaListQuery, viewer: TagViewer) {
  const projectId = projectIdOf(space)
  const filters = await listFilters(query, viewer, projectId ? { OR: [{ projectId: null }, { projectId }] } : { projectId: null })
  const where: Prisma.MediaWhereInput = {
    projectId,
    deletedAt: query.status === 'trash' ? { not: null } : null,
    ...(query.status === 'trash' ? {} : await folderWhere(space, query.folder ?? null, Boolean(query.recursive))),
    ...(filters.length ? { AND: filters } : {}),
  }
  return pageOfMedia(where, query, viewer)
}

/**
 * Médias actifs de plusieurs espaces (page « Médias », niveau « Tous les médias » ;
 * architecture-media-view.md) : la bibliothèque si elle est lisible et les projets actifs lisibles
 * (`readableSpaces`, calculés depuis la session). Mêmes filtres que `listMedia`, sans dossier ni
 * corbeille (propres à un espace, MV8 et MV9) ; un slug d'étiquette est cherché dans chaque espace
 * (MV10). `spaces` : chaque espace avec son nombre de médias actifs et les portées de l'utilisateur.
 */
export async function listAllMedia(spaces: ReadableSpaces, query: MediaListQuery, viewer: TagViewer) {
  const scope = mediaSpacesWhere(spaces.library !== null, spaces.selection)
  const counts = scope ? await spaceMediaCounts(scope) : new Map<string | null, number>()
  const summaries = toSpaceSummaries(spaces, counts)
  if (!scope) return { items: [], total: 0, page: query.page, pageSize: MEDIA_PAGE_SIZE, spaces: summaries }
  const filters = await listFilters(query, viewer, tagSpacesWhere(spaces.selection))
  // Sans filtre, le total est la somme des nombres par espace, déjà lus : pas de second comptage.
  const total = filters.length === 0 ? [...counts.values()].reduce((sum, count) => sum + count, 0) : undefined
  const page = await pageOfMedia({ AND: [scope, ...filters], deletedAt: null }, query, viewer, total)
  return { ...page, spaces: summaries }
}

/**
 * Conditions des filtres d'une liste (recherche, type, visibilité, étiquettes), communes à un espace
 * et à plusieurs. `tagScope` : étiquettes utilisables sur les médias listés, où chercher les slugs.
 */
async function listFilters(query: MediaListQuery, viewer: TagViewer, tagScope: Prisma.TagWhereInput): Promise<Prisma.MediaWhereInput[]> {
  const filters: Prisma.MediaWhereInput[] = []
  if (query.q) {
    // Colonnes normalisées : insensible à la casse et aux accents sur les trois bases.
    const term = normalizeSearchText(query.q)
    filters.push({ OR: [{ searchTitle: { contains: term } }, { searchName: { contains: term } }, { searchAlt: { contains: term } }] })
  }
  if (query.kind) filters.push({ kind: query.kind as MediaKind })
  if (query.visibility) filters.push({ visibility: query.visibility })
  if (query.served) filters.push(servedFilter(query.served))
  if (query.tags?.length || query.untagged) {
    const groups = await resolveTagSlugGroups(tagScope, query.tags ?? [], viewer)
    const tagWhere = await tagGroupsFilterWhere(groups, { slugs: query.tags, match: query.match, untagged: query.untagged }, viewer)
    if (tagWhere) filters.push(tagWhere)
  }
  return filters
}

/**
 * Filtre de diffusion (heure UTC de la dernière diffusion, `lastServedHour`) : jamais servi, ou dormant (ni servi ni
 * envoyé depuis ANALYTICS_DORMANT_DAYS jours ; un média récent n'est pas encore dormant).
 */
function servedFilter(filter: MediaServedFilter, now = Date.now()): Prisma.MediaWhereInput {
  if (filter === 'never') return { lastServedHour: null }
  const since = now - ANALYTICS_DORMANT_DAYS * 86_400_000
  return { createdAt: { lt: new Date(since) }, OR: [{ lastServedHour: null }, { lastServedHour: { lt: hourKey(since) } }] }
}

/**
 * Page de médias (24) selon le tri demandé, avec le total (compté, sauf s'il est déjà connu). Filtre de diffusion :
 * taille totale des originaux en plus (stockage récupérable, architecture-analytics § 9.1).
 */
async function pageOfMedia(where: Prisma.MediaWhereInput, query: MediaListQuery, viewer: TagViewer, knownTotal?: number) {
  const prisma = await usePrisma()
  const [total, items, sizes] = await Promise.all([
    knownTotal ?? prisma.media.count({ where }),
    prisma.media.findMany({
      where,
      include: MEDIA_LIST_INCLUDE,
      orderBy: SORTS[query.sort],
      skip: (query.page - 1) * MEDIA_PAGE_SIZE,
      take: MEDIA_PAGE_SIZE,
    }),
    query.served ? prisma.media.aggregate({ where, _sum: { size: true } }) : null,
  ])
  return {
    items: items.map(item => toMediaSummary(item, viewer)),
    total,
    /** Taille totale des originaux listés (filtre de diffusion seulement), sinon null. */
    totalSize: sizes ? sizes._sum.size ?? 0 : null,
    page: query.page,
    pageSize: MEDIA_PAGE_SIZE,
  }
}

// ─── Écriture ────────────────────────────────────────────────────────────────

export interface AnalyzedUpload {
  kind: MediaKind
  mimeType: string
  extension: string
  inspected: InspectedMedia
}

/**
 * Identifie le fichier d'après son contenu (signature binaire), jamais d'après le nom ou le
 * type annoncés par le client, puis le fait analyser par le gestionnaire de son genre (images : dans
 * la file bornée des traitements, 503 SERVER_BUSY si elle est pleine ; vidéos : lecture d'en-têtes,
 * hors file). Types acceptés par défaut : ceux de l'installation en ce moment (formats convertis — MKV,
 * AVI… — seulement quand le traitement des vidéos est actif, DD32), la même liste que la réception.
 *
 * Genre fixé après l'analyse (.claude/architecture-audio.md § 4.1) : le gestionnaire peut réaffecter le fichier
 * à un autre des types possibles du type reconnu (`MediaTypeChange` : MP4 ou WebM sans vidéo → son, M4A avec
 * une vidéo → vidéo…), puis le type définitif doit être accepté (une restriction n'est jamais élargie) et
 * respecter la limite de son genre (`options.maxSizeFor` : 413 après la réception complète).
 */
export function analyzeUpload(upload: ReceivedUpload, options: UploadOptions = {}): Promise<AnalyzedUpload> {
  return withSpan('media.analyse', { 'surgemedia.file.size': upload.size }, async (span) => {
    const analyzed = await analyze(upload, options)
    span?.set({ 'surgemedia.media.kind': analyzed.kind, 'surgemedia.file.type': analyzed.mimeType })
    return analyzed
  })
}

async function analyze(upload: ReceivedUpload, options: UploadOptions): Promise<AnalyzedUpload> {
  const sniffed = await sniffMimeType(upload.path)
  const accepted = options.acceptedTypes ?? acceptedMimeTypes(await videoProcessingActive())
  const possible = sniffed ? possibleMimeTypes(sniffed) : []
  if (!possible.some(type => accepted.includes(type))) throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted })

  let mimeType = sniffed!
  const tried = new Set<string>()
  for (;;) {
    tried.add(mimeType)
    const kind = mediaKindForMime(mimeType)
    const handler = kind ? handlerFor(kind) : undefined
    if (!kind || !handler) throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted })
    const type = mimeType
    const inspect = () => handler.inspect(upload.path, type)
    let inspected: InspectedMedia
    try {
      inspected = await (handler.queued === false ? inspect() : runProcessing(inspect))
    }
    catch (error) {
      if (error instanceof MediaTypeChange) {
        // Réaffectation bornée aux types possibles du type reconnu, chacun essayé une fois, et aux types
        // acceptés : un type refusé n'est pas analysé (ffprobe épargné pour un Ogg Theora sans traitement).
        if (!possible.includes(error.mimeType) || tried.has(error.mimeType) || !accepted.includes(error.mimeType)) {
          throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted, detail: error.message })
        }
        mimeType = error.mimeType
        continue
      }
      // Contenu refusé par le gestionnaire (MOV sans piste vidéo, AAC brut…) : même réponse qu'un type inconnu.
      const data = (error as { data?: { code?: string, detail?: string } } | null)?.data
      if (data?.code === 'UNSUPPORTED_TYPE') throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted, detail: data.detail })
      throw error
    }
    if (!accepted.includes(mimeType)) throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted })
    const maxSize = options.maxSizeFor?.(mimeType)
    if (maxSize !== undefined && upload.size > maxSize) throw mediaError(413, 'FILE_TOO_LARGE', { maxSize })
    return { kind, mimeType, extension: extensionForMime(mimeType)!, inspected }
  }
}

/** Préparation du gestionnaire (vidéos, sons), ou fichier reçu stocké tel quel. */
async function prepareOriginal(upload: ReceivedUpload, analyzed: AnalyzedUpload): Promise<PreparedMedia> {
  const handler = handlerFor(analyzed.kind)
  const prepare = handler?.prepare
  if (!prepare) return { inspected: analyzed.inspected, file: null }
  return withSpan('media.prepare', { 'surgemedia.media.kind': analyzed.kind, 'surgemedia.file.type': analyzed.mimeType }, async () =>
    prepare.call(handler, upload.path, analyzed.mimeType, analyzed.inspected))
}

/** Fichier écrit dans le stockage : clé, taille et empreinte du fichier **stocké** (préparé ou non). */
interface StoredOriginal {
  key: string
  size: number
  checksum: string
  inspected: InspectedMedia
  /** Pochette retirée du fichier préparé (son, A1-2), à reprendre comme affiche (`attachCover`). */
  cover: Buffer | null
}

async function storeOriginal(upload: ReceivedUpload, analyzed: AnalyzedUpload, prepared?: PreparedMedia): Promise<StoredOriginal> {
  const { inspected, file, cover = null } = prepared ?? await prepareOriginal(upload, analyzed)
  const storage = await useMediaStorage()
  const key = originalKey(analyzed.extension)
  if (!file) {
    await storage.put(key, createReadStream(upload.path), { contentType: analyzed.mimeType, size: upload.size })
    return { key, size: upload.size, checksum: upload.checksum, inspected, cover }
  }

  // Fichier préparé : empreinte calculée pendant l'écriture (même passage que la copie).
  const hash = createHash('sha256')
  let written = 0
  const content = file.open()
  async function* hashed() {
    for await (const chunk of content) {
      written += (chunk as Buffer).length
      hash.update(chunk as Buffer)
      yield chunk
    }
  }
  await storage.put(key, Readable.from(hashed()), { contentType: analyzed.mimeType, size: file.size })
  if (written !== file.size) {
    await storage.delete(key)
    throw new Error(`[surge-media] Fichier préparé incomplet (${written} octets écrits sur ${file.size}).`)
  }
  return { key, size: file.size, checksum: hash.digest('hex'), inspected, cover }
}

function fileData(upload: ReceivedUpload, analyzed: AnalyzedUpload, stored: StoredOriginal): FileData {
  return {
    kind: analyzed.kind,
    storageKey: stored.key,
    originalName: upload.filename,
    searchName: normalizeSearchText(upload.filename),
    mimeType: analyzed.mimeType,
    size: stored.size,
    checksum: stored.checksum,
    width: stored.inspected.width,
    height: stored.inspected.height,
    duration: stored.inspected.duration,
    metadata: stored.inspected.metadata as Prisma.InputJsonValue,
  }
}

/** Champs d'un nouveau fichier (`fileData`). */
interface FileData {
  kind: MediaKind
  storageKey: string
  originalName: string
  searchName: string
  mimeType: string
  size: number
  checksum: string
  width: number | null
  height: number | null
  duration: number | null
  metadata: Prisma.InputJsonValue
}

/**
 * Le nouveau fichier d'une vidéo ou d'un son doit-il être traité ? Oui quand le traitement est actif ; toujours
 * pour un format converti (MKV, AIFF…), accepté seulement parce qu'il l'était à la réception : sans tâche, il ne
 * serait jamais lisible. Un son n'a de tâche que si un rendu lui sert (audio-plan.ts, DA20).
 */
async function processesFile(file: Pick<FileData, 'kind' | 'mimeType' | 'metadata'>): Promise<boolean> {
  if (!isProcessedKind(file.kind)) return false
  if (CONVERTED_MIME_TYPES.includes(file.mimeType)) return true
  if (file.kind === 'AUDIO' && !audioRenditionUseful(audioMetadata(file.metadata), useVideoProcessingSettings().audioRendition)) return false
  return videoProcessingActive()
}

/**
 * Média actif d'un espace qui porte exactement cette référence d'origine (le plus récent), ou null.
 * Comparaison refaite ici à l'identique : la collation par défaut de MySQL ignore la casse, les
 * accents et les espaces de fin, celles de SQLite et de PostgreSQL non.
 */
export async function findMediaBySourceRef(space: Space, sourceRef: string): Promise<Pick<Media, 'id' | 'sourceRef'> | null> {
  const prisma = await usePrisma()
  const candidates = await prisma.media.findMany({
    where: { projectId: projectIdOf(space), sourceRef, deletedAt: null },
    select: { id: true, sourceRef: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: SOURCE_REF_CANDIDATES,
  })
  return candidates.find(candidate => candidate.sourceRef === sourceRef) ?? null
}

/** Variantes de casse ou d'accents d'une même référence lues au plus (MySQL) : très au-delà du plausible. */
const SOURCE_REF_CANDIDATES = 50

/**
 * Nouveau média dans un espace : fichier écrit dans le stockage puis enregistré en base (annulé si l'une échoue).
 * Vidéo ou son à traiter : tâche créée dans la même écriture (création imbriquée, atomique), état « en attente ».
 * `provenance.sourceRef` (import par l'API v1) : refus si un média actif de l'espace la porte déjà
 * (409 SOURCE_REF_EXISTS, `data.mediaId`), avant toute analyse et toute écriture. Deux envois simultanés
 * de la même référence peuvent passer tous les deux (aucune contrainte en base) : l'outil d'import
 * n'envoie jamais deux fois la même en parallèle.
 */
export async function createMedia(
  space: Space,
  upload: ReceivedUpload,
  input: MediaMetadataInput,
  provenance: MediaProvenance,
  options: CreateMediaOptions = {},
): Promise<MediaWithUploader> {
  const folderId = input.folderId ?? null
  if (folderId) await requireFolderInSpace(space, folderId)
  const sourceRef = provenance.sourceRef ?? null
  // Reprise d'un import : rien n'est analysé ni stocké pour une référence déjà présente.
  if (sourceRef) {
    const existing = await findMediaBySourceRef(space, sourceRef)
    if (existing) throw mediaError(409, 'SOURCE_REF_EXISTS', { mediaId: existing.id })
  }
  const analyzed = await analyzeUpload(upload, options)
  const storage = await useMediaStorage()
  const stored = await storeOriginal(upload, analyzed)
  let recorded = false
  try {
    const prisma = await usePrisma()
    const title = input.title ?? null
    const altText = input.altText ?? null
    const data = fileData(upload, analyzed, stored)
    const processing = await processesFile(data)
    const created = await prisma.media.create({
      data: {
        ...(options.id ? { id: options.id } : {}),
        ...data,
        ...mediaSearchColumns({ originalName: upload.filename, title, altText }),
        projectId: projectIdOf(space),
        folderId,
        visibility: input.visibility ?? 'PUBLIC',
        title,
        altText,
        ...provenanceData(provenance),
        sourceRef,
        ...(processing
          // Média d'un import (IM9) : après les envois courants, sauf si le fichier est retenu en attendant.
          ? { processingState: 'PENDING', jobs: { create: { sourceKey: stored.key, priority: jobPriority(data.kind, data.metadata, sourceRef ? IMPORT_PRIORITY : 0), runAfter: new Date() } } }
          : {}),
      },
      include: MEDIA_INCLUDE,
    })
    recorded = true
    // Pochette d'un son (A1-2) : affiche du nouveau média, sans nouvelle version (aucun dérivé n'existe).
    const covered = Boolean(stored.cover && await attachCover(created, stored.cover))
    const tagIds = options.tagIds ?? []
    if (tagIds.length) await prisma.mediaTag.createMany({ data: tagIds.map(tagId => ({ mediaId: created.id, tagId })) })
    const result = covered || tagIds.length ? await findMediaOrFail(created.id) : created
    await mediaChanged([created.id], space)
    await emitMediaEvents([{ type: 'media.created', mediaId: created.id, projectId: created.projectId, actor: provenanceActor(provenance), origin: 'upload' }])
    if (processing) notifyJobQueued()
    pregenerateVariants(result)
    return result
  }
  catch (error) {
    // Média déjà enregistré (panne sur ses étiquettes, ses événements) : il garde son fichier.
    if (!recorded) await storage.delete(stored.key)
    throw error
  }
}

/**
 * Remplace le fichier en conservant l'identifiant et les métadonnées éditoriales (titre, texte
 * alternatif, visibilité). Nouvelle clé + version incrémentée : les URL changent, les caches ne
 * servent jamais l'ancien fichier. Mise à jour conditionnée à la version lue (409 si concurrente).
 */
export async function replaceMediaFile(media: Media, upload: ReceivedUpload, options: UploadOptions = {}, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
  const analyzed = await analyzeUpload(upload, options)
  if (analyzed.kind !== media.kind) throw mediaError(422, 'KIND_MISMATCH')
  const stored = await storeOriginal(upload, analyzed)
  const replaced = await withCover(await commitNewFile(media, fileData(upload, analyzed, stored)), stored.cover)
  await emitUpdated(replaced, fileChanges(media, replaced), actor)
  return replaced
}

interface CommitOptions {
  /**
   * Réécriture sans perte faite par cette tâche (retrait des pistes de métadonnées, réparation d'un WebM) :
   * la tâche continue sur le nouveau fichier (`sourceKey` mis à jour) au lieu d'être annulée et recréée.
   * Écriture conditionnée à son bail et à son fichier.
   */
  carry?: JobLease
}

type CommitOutcome
  = | { status: 'ok', renditions: MediaRendition[], streams: MediaStream[], queued: boolean }
    | { status: 'conflict' | 'lost' }

/**
 * Nouveau fichier d'un média (déjà écrit dans le stockage), en une transaction qui commence par une
 * écriture conditionnelle (video-processing/jobs.ts, « écriture d'abord ») : version incrémentée si
 * personne ne l'a changée entre-temps et hors corbeille ; tâches actives annulées, rendus et paquets de
 * streaming de l'ancien fichier retirés (ils ne le décrivent plus) ; nouvelle tâche si le traitement est actif (`carry` : la
 * tâche en cours continue). Ne supprime aucun fichier : voir `commitNewFile`.
 */
async function commitFile(media: Media, data: FileData, options: CommitOptions = {}): Promise<CommitOutcome> {
  const prisma = await usePrisma()
  const now = new Date()
  const { carry } = options
  const processed = isProcessedKind(data.kind)
  const processing = !carry && await processesFile(data)
  // Vidéo ou son sans traitement : l'état de l'ancien fichier ne décrit pas le nouveau (« non concerné »).
  const state: Prisma.MediaUncheckedUpdateManyInput = carry || !processed ? {} : { processingState: processing ? 'PENDING' : null }
  return prisma.$transaction(async (tx): Promise<CommitOutcome> => {
    if (carry && !await renewLease(tx, carry, now)) return { status: 'lost' }
    const { count } = await tx.media.updateMany({
      where: { id: media.id, version: media.version, deletedAt: null, ...(carry ? { storageKey: carry.sourceKey } : {}) },
      data: { ...data, ...state, version: { increment: 1 } },
    })
    if (count !== 1) {
      if (!carry) return { status: 'conflict' }
      // Bail renouvelé, verrou d'écriture pris : la lecture est sûre. Même fichier, hors corbeille : seule la
      // version a changé (affiche, point d'intérêt) — conflit, relu et refait par commitRewrittenFile ; un
      // autre fichier ou la corbeille rendent la tâche caduque.
      const same = await tx.media.count({ where: { id: media.id, storageKey: carry.sourceKey, deletedAt: null } })
      return { status: same === 1 ? 'conflict' : 'lost' }
    }
    const renditions = processed ? await tx.mediaRendition.findMany({ where: { mediaId: media.id } }) : []
    if (renditions.length > 0) await tx.mediaRendition.deleteMany({ where: { mediaId: media.id } })
    const streams = data.kind === 'VIDEO' ? await tx.mediaStream.findMany({ where: { mediaId: media.id } }) : []
    if (streams.length > 0) await tx.mediaStream.deleteMany({ where: { mediaId: media.id } })
    if (carry) {
      await tx.mediaJob.updateMany({ where: { id: carry.id, lockedBy: carry.lockedBy, status: 'RUNNING' }, data: { sourceKey: data.storageKey } })
      return { status: 'ok', renditions, streams, queued: false }
    }
    if (processed) await cancelActiveJobs(tx, media.id, now)
    if (processing) await enqueueJob(tx, { mediaId: media.id, sourceKey: data.storageKey, priority: jobPriority(data.kind, data.metadata) }, now)
    return { status: 'ok', renditions, streams, queued: processing }
  }, JOB_TRANSACTION)
}

/** Suppression après validation : un échec ne laisse qu'un fichier orphelin (journalisé), jamais une erreur à l'utilisateur. */
async function deleteQuietly(mediaId: string, target: string, task: () => Promise<void>): Promise<void> {
  try {
    await task()
  }
  catch (error) {
    log.error('storage.cleanup.failed', { mediaId, target }, error)
  }
}

/** Après un nouveau fichier : ancien original, rendus, paquets de streaming et dérivés de l'ancienne version supprimés, caches invalidés. */
async function afterNewFile(media: Media, outcome: Extract<CommitOutcome, { status: 'ok' }>): Promise<MediaWithUploader> {
  const storage = await useMediaStorage()
  await deleteQuietly(media.id, `variants v${media.version}`, () => deleteVersionVariants(media))
  await deleteQuietly(media.id, 'original', () => storage.delete(media.storageKey))
  for (const rendition of outcome.renditions) {
    await deleteQuietly(media.id, `rendition ${rendition.name}`, () => storage.delete(rendition.storageKey))
  }
  for (const stream of outcome.streams) {
    await deleteQuietly(media.id, `stream ${stream.protocol}`, () => storage.deletePrefix(stream.storagePrefix))
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  if (outcome.queued) notifyJobQueued()
  const replaced = await findMediaOrFail(media.id)
  pregenerateVariants(replaced)
  return replaced
}

/**
 * Enregistre le nouveau fichier d'un média (déjà écrit dans le stockage) : version incrémentée si
 * personne ne l'a changée entre-temps (sinon 409 et nouveau fichier supprimé), puis suppression de
 * l'ancien fichier, des rendus de l'ancien fichier et des dérivés de l'ancienne version.
 */
async function commitNewFile(media: Media, data: FileData): Promise<MediaWithUploader> {
  const storage = await useMediaStorage()
  let outcome: CommitOutcome
  try {
    outcome = await commitFile(media, data)
  }
  catch (error) {
    await storage.delete(data.storageKey)
    throw error
  }
  if (outcome.status !== 'ok') {
    await storage.delete(data.storageKey)
    throw mediaError(409, 'VERSION_CONFLICT')
  }
  return afterNewFile(media, outcome)
}

/**
 * Métadonnées d'une vidéo relue par le lecteur de D1 (`hdr` toujours null, `rewrites` toujours []),
 * complétées de ce que le traitement savait déjà du même contenu : courbe HDR (ffprobe) et réécritures
 * sans perte déjà faites (plus `rewrite`, celle qui vient d'être faite).
 */
function withProcessingMetadata(
  metadata: InspectedMedia['metadata'],
  previous: VideoMetadata | null,
  extra: { hdr?: VideoHdrTransfer | null, rewrite?: VideoRewrite } = {},
): InspectedMedia['metadata'] {
  const rewrites = new Set<VideoRewrite>(previous?.rewrites ?? [])
  if (extra.rewrite) rewrites.add(extra.rewrite)
  return {
    ...metadata,
    hdr: extra.hdr !== undefined ? extra.hdr : previous?.hdr ?? null,
    rewrites: VIDEO_REWRITES.filter(rewrite => rewrites.has(rewrite)),
  }
}

/**
 * Prépare le fichier déjà stocké d'une vidéo ou d'un son (envoyé avant la préparation, ou réglage changé
 * depuis) : même chemin qu'un remplacement par le même fichier — nouvelle version, anciennes URL redirigées.
 * Rien à faire : le média est seulement marqué comme examiné (`metadata.prepared = []`), même version.
 */
export async function prepareStoredMedia(media: Media, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
  const storage = await useMediaStorage()
  const upload = await temporaryCopy(await storage.getStream(media.storageKey), media.originalName)
  const previous = videoMetadata(media.metadata)
  // Vidéo : ce que le traitement savait déjà du même contenu est gardé. Son : métadonnées du lecteur telles quelles.
  const metadataOf = (inspected: InspectedMedia) => (media.kind === 'VIDEO' ? withProcessingMetadata(inspected.metadata, previous) : inspected.metadata) as Prisma.InputJsonValue
  try {
    const analyzed = await analyzeUpload(upload)
    if (analyzed.kind !== media.kind) throw mediaError(422, 'KIND_MISMATCH')
    const prepared = await prepareOriginal(upload, analyzed)
    if (prepared.file) {
      const stored = await storeOriginal(upload, analyzed, prepared)
      const data = fileData(upload, analyzed, stored)
      const rewritten = await withCover(await commitNewFile(media, { ...data, metadata: metadataOf(stored.inspected) }), stored.cover)
      await emitUpdated(rewritten, fileChanges(media, rewritten), actor)
      return rewritten
    }
    const prisma = await usePrisma()
    const { count } = await prisma.media.updateMany({
      where: { id: media.id, version: media.version },
      data: { metadata: metadataOf(prepared.inspected) },
    })
    if (count !== 1) throw mediaError(409, 'VERSION_CONFLICT')
    await mediaChanged([media.id], spaceOfMedia(media))
    return await findMediaOrFail(media.id)
  }
  finally {
    await upload.cleanup()
  }
}

/** Dérivés d'une version qui n'est plus servie (lignes puis fichiers) : ses URL redirigent vers la nouvelle. */
async function deleteVersionVariants(media: Pick<Media, 'id' | 'version'>): Promise<void> {
  const prisma = await usePrisma()
  await prisma.mediaVariant.deleteMany({ where: { mediaId: media.id, transformation: { startsWith: `v${media.version}/` } } })
  const storage = await useMediaStorage()
  await storage.deletePrefix(`${variantPrefix(media.id)}v${media.version}-`)
}

/**
 * Métadonnées éditoriales (titre, texte alternatif, visibilité, dossier) et point d'intérêt. Un
 * point d'intérêt modifié crée une **nouvelle version** (architecture phase C, CD8) : toutes les
 * URL changent (les anciennes redirigent), les dérivés de l'ancienne version sont supprimés et
 * régénérés à la demande. Mise à jour conditionnée à la version lue (409 si concurrente).
 */
export async function updateMediaMetadata(
  media: Media,
  input: Omit<MediaMetadataInput, 'tagIds'>,
  actor: WebhookActor = SYSTEM_ACTOR,
  tags: MediaTagsPlan | null = null,
): Promise<MediaWithUploader> {
  const { focalPoint, ...fields } = input
  // Champs visibles dans l'API qui changent vraiment (`media.updated`, un seul événement pour la requête).
  const changes: MediaChangeField[] = []
  if (fields.title !== undefined && (fields.title ?? null) !== media.title) changes.push('title')
  if (fields.altText !== undefined && (fields.altText ?? null) !== media.altText) changes.push('altText')
  if (fields.visibility !== undefined && fields.visibility !== media.visibility) changes.push('visibility')
  if (fields.folderId !== undefined && (fields.folderId ?? null) !== media.folderId) changes.push('folder')
  if (tags?.changed) changes.push('tags')
  if (fields.folderId) await requireFolderInSpace(spaceOfMedia(media), fields.folderId)
  const data: Prisma.MediaUncheckedUpdateManyInput = { ...fields }
  if (fields.title !== undefined) data.searchTitle = fields.title ? normalizeSearchText(fields.title) : null
  if (fields.altText !== undefined) data.searchAlt = fields.altText ? normalizeSearchText(fields.altText) : null
  const prisma = await usePrisma()

  if (focalPoint !== undefined && !sameFocalPoint(focalPoint, mediaFocalPoint(media))) {
    if (!hasDerivedFiles(media)) throw createError({ statusCode: 400, statusMessage: 'Only images, and videos and audio files with a poster image, have a focal point.' })
    if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
    const { count } = await prisma.media.updateMany({
      where: { id: media.id, version: media.version },
      data: { ...data, focalX: focalPoint?.x ?? null, focalY: focalPoint?.y ?? null, version: { increment: 1 } },
    })
    if (count !== 1) throw mediaError(409, 'VERSION_CONFLICT')
    await deleteVersionVariants(media)
    if (tags?.changed) await applyMediaTags(tags)
    await mediaChanged([media.id], spaceOfMedia(media))
    const updated = await findMediaOrFail(media.id)
    await emitUpdated(media, [...changes, 'focalPoint'], actor)
    pregenerateVariants(updated)
    return updated
  }

  let updated = await prisma.media.update({ where: { id: media.id }, data, include: MEDIA_INCLUDE })
  if (tags?.changed) {
    await applyMediaTags(tags)
    updated = await findMediaOrFail(media.id)
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  await emitUpdated(media, changes, actor)
  return updated
}

/**
 * Corbeille : le média n'est plus diffusé mais reste restaurable. Ses tâches de traitement sont annulées (aucun
 * calcul pour un média en corbeille, ffmpeg arrêté au prochain contrôle) ; son état est gardé.
 */
export async function trashMedia(media: Media, actor: WebhookActor = SYSTEM_ACTOR): Promise<void> {
  const prisma = await usePrisma()
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.media.update({ where: { id: media.id }, data: { deletedAt: now } })
    if (isProcessedKind(media.kind)) await cancelActiveJobs(tx, media.id, now)
  }, JOB_TRANSACTION)
  await mediaChanged([media.id], spaceOfMedia(media))
  if (!media.deletedAt) await emitMediaEvents([{ type: 'media.trashed', mediaId: media.id, projectId: media.projectId, actor }])
}

/**
 * Restauration. Vidéo ou son dont le traitement n'était pas terminé (en attente, en cours ou en échec), traitement
 * actif : nouvelle tâche (celle d'avant a été annulée par la corbeille). Traitement inactif : « en attente »
 * sans tâche, repris par le rattrapage quand le traitement redevient actif. Média hors de la corbeille
 * (double clic, deux onglets) : rien ne change — surtout pas l'annulation d'un traitement en cours.
 */
export async function restoreMedia(media: Media, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  const prisma = await usePrisma()
  const now = new Date()
  const active = isProcessedKind(media.kind) && await videoProcessingActive()
  const outcome = await prisma.$transaction(async (tx) => {
    // Écriture conditionnelle d'abord (jobs.ts, « écriture d'abord ») : seulement depuis la corbeille.
    const { count } = await tx.media.updateMany({ where: { id: media.id, deletedAt: { not: null } }, data: { deletedAt: null } })
    if (count !== 1) return 'unchanged' as const
    const restored = await tx.media.findUniqueOrThrow({ where: { id: media.id } })
    const state = restored.processingState
    if (!isProcessedKind(restored.kind) || state === null || state === 'READY') return 'restored' as const
    if (!active) {
      if (state === 'PROCESSING') await tx.media.updateMany({ where: { id: media.id }, data: { processingState: 'PENDING' } })
      return 'restored' as const
    }
    await tx.media.updateMany({ where: { id: media.id }, data: { processingState: 'PENDING' } })
    await cancelActiveJobs(tx, media.id, now)
    await enqueueJob(tx, { mediaId: media.id, sourceKey: restored.storageKey, priority: jobPriority(restored.kind, restored.metadata) }, now)
    return 'queued' as const
  }, JOB_TRANSACTION)
  if (outcome !== 'unchanged') {
    await mediaChanged([media.id], spaceOfMedia(media))
    await emitMediaEvents([{ type: 'media.restored', mediaId: media.id, projectId: media.projectId, actor }])
  }
  if (outcome === 'queued') notifyJobQueued()
  return findMediaOrFail(media.id)
}

/**
 * Suppression définitive (depuis la corbeille uniquement) : enregistrement d'abord (plus aucune
 * référence), fichiers ensuite. Un échec de suppression physique ne laisse qu'un fichier orphelin.
 */
export async function purgeMedia(media: Media, actor: WebhookActor = SYSTEM_ACTOR): Promise<void> {
  if (!media.deletedAt) throw mediaError(409, 'NOT_IN_TRASH')
  const prisma = await usePrisma()
  await prisma.media.delete({ where: { id: media.id } })
  await mediaChanged([media.id], spaceOfMedia(media))
  await emitMediaEvents([{ type: 'media.deleted', mediaId: media.id, projectId: media.projectId, actor, reason: 'purged', gone: media }])
  await deleteStoredFiles([media])
}

/**
 * Supprime du stockage l'original et les dérivés de médias déjà effacés de la base. Ne lève
 * jamais : un échec ne laisse que des fichiers orphelins, signalés dans le journal.
 */
export async function deleteStoredFiles(items: Pick<Media, 'id' | 'storageKey'>[]): Promise<void> {
  const storage = await useMediaStorage()
  for (const item of items) {
    try {
      await storage.delete(item.storageKey)
      await storage.deletePrefix(variantPrefix(item.id))
    }
    catch (error) {
      log.error('storage.delete.failed', { mediaId: item.id }, error)
    }
  }
}

// ─── Duplication, déplacement ────────────────────────────────────────────────

/** Colonnes d'aperçu de chargement d'une copie (version 1) : celui de l'original s'il est valable. */
function copiedPlaceholder(media: Media) {
  const placeholder = mediaPlaceholder(media)
  return placeholder ? { placeholder: placeholder.thumbhash, placeholderColor: placeholder.color, placeholderVersion: 1 } : {}
}

/**
 * Copie indépendante d'un média dans un espace (le même ou un autre) et l'un de ses dossiers
 * (racine par défaut) : nouvel identifiant, version 1, fichier copié dans le stockage, métadonnées
 * reprises (point d'intérêt compris), provenance conservée. Les dérivés ne sont pas copiés :
 * l'aperçu est pré-généré. Vidéo ou son traité (phase D3) : rendus copiés (copie côté stockage, aucun calcul) et état
 * du traitement repris ; un média dont le traitement n'était pas terminé reçoit sa propre tâche quand le
 * traitement est actif (sans refaire les rendus copiés).
 */
export async function duplicateMedia(media: Media, target: Space, provenance: MediaProvenance, folderId: string | null = null): Promise<MediaWithUploader> {
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
  if (folderId) await requireFolderInSpace(target, folderId)
  const storage = await useMediaStorage()
  const key = originalKey(extensionForMime(media.mimeType) ?? 'bin')
  await storage.copy(media.storageKey, key)
  try {
    const prisma = await usePrisma()
    const copy = await prisma.media.create({
      data: {
        projectId: projectIdOf(target),
        folderId,
        kind: media.kind,
        visibility: media.visibility,
        storageKey: key,
        originalName: media.originalName,
        mimeType: media.mimeType,
        size: media.size,
        checksum: media.checksum,
        width: media.width,
        height: media.height,
        duration: media.duration,
        title: media.title,
        altText: media.altText,
        focalX: media.focalX,
        focalY: media.focalY,
        // Même fichier, même point d'intérêt : l'aperçu de chargement valable de l'original vaut pour la copie.
        ...copiedPlaceholder(media),
        ...mediaSearchColumns(media),
        // Json? : null s'omet (Prisma exige sinon une valeur spéciale, importée à l'exécution).
        ...(media.metadata === null ? {} : { metadata: media.metadata as Prisma.InputJsonValue }),
        duplicatedFromId: media.id,
        ...provenanceData(provenance),
      },
      include: MEDIA_INCLUDE,
    })
    // Étiquettes (architecture-tags.md, TG9) : toutes dans le même espace ; ailleurs, globales et homonymes.
    const tagIds = await prisma.$transaction(tx => carriedTags(tx, media.id, projectIdOf(target)))
    if (tagIds.length) await prisma.mediaTag.createMany({ data: tagIds.map(tagId => ({ mediaId: copy.id, tagId })) })
    if (media.kind === 'VIDEO' || media.kind === 'AUDIO') await copyTextTracks(media, copy.id)
    const withPoster = media.posterKey ? await copyPoster(media, copy) : copy
    // Copie déjà enregistrée : un échec ici ne doit pas supprimer son original (bloc catch ci-dessous).
    const queued = isProcessedKind(media.kind) && await copyProcessing(media, copy).catch((error: unknown) => {
      log.error('media.copy.processing_failed', { mediaId: media.id, copyId: copy.id }, error)
      return false
    })
    const duplicate = media.kind === 'VIDEO' || media.kind === 'AUDIO' || tagIds.length ? await findMediaOrFail(copy.id) : withPoster
    await mediaChanged([copy.id], target)
    await emitMediaEvents([{ type: 'media.created', mediaId: copy.id, projectId: copy.projectId, actor: provenanceActor(provenance), origin: 'duplicate' }])
    if (queued) notifyJobQueued()
    pregenerateVariants(duplicate)
    return duplicate
  }
  catch (error) {
    await storage.delete(key)
    throw error
  }
}

/**
 * Change l'espace d'un média sans changer son identifiant ni ses URL (fichier et dérivés
 * inchangés). Il quitte son dossier, propre à l'ancien espace, pour `folderId` (dossier de
 * l'espace cible, racine par défaut). Étiquettes (TG9) : globales gardées, celles de l'ancien projet
 * remplacées par leurs homonymes du projet cible, sinon retirées.
 */
export async function moveMedia(media: Media, target: Space, folderId: string | null = null, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
  if (folderId) await requireFolderInSpace(target, folderId)
  const prisma = await usePrisma()
  const moved = await prisma.$transaction(async (tx) => {
    const tagIds = await carriedTags(tx, media.id, projectIdOf(target))
    await replaceMediaTagLinks(tx, media.id, tagIds)
    return tx.media.update({
      where: { id: media.id },
      data: { projectId: projectIdOf(target), folderId },
      include: MEDIA_INCLUDE,
    })
  })
  await mediaChanged([media.id], spaceOfMedia(media), target)
  // Chaque projet ne voit que le sien : départ (`media.deleted`, moved) et arrivée (`media.created`, move).
  if (media.projectId !== moved.projectId) {
    await emitMediaEvents([
      { type: 'media.deleted', mediaId: media.id, projectId: media.projectId, actor, reason: 'moved', gone: media },
      { type: 'media.created', mediaId: media.id, projectId: moved.projectId, actor, origin: 'move' },
    ])
  }
  return moved
}

// ─── Image d'affiche (vidéos, phase D2 ; sons, A1-2) ─────────────────────────

/** Types d'image acceptés pour une affiche (normalisée ensuite en JPEG). */
export const POSTER_TYPES: readonly string[] = Object.keys(ACCEPTED_MEDIA_TYPES.IMAGE ?? {})

export { POSTER_KINDS }

function requirePosterTarget(media: Media): void {
  if (!POSTER_KINDS.includes(media.kind)) throw mediaError(422, 'KIND_MISMATCH', { detail: 'Only videos and audio files have a poster image.' })
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
}

/** Image reçue (affiche envoyée, pochette) normalisée en JPEG dans la file des traitements d'images. */
async function normalizedPosterImage(path: string): Promise<Awaited<ReturnType<typeof normalizePoster>>> {
  const mimeType = await sniffMimeType(path)
  if (!mimeType || !POSTER_TYPES.includes(mimeType)) throw mediaError(415, 'UNSUPPORTED_TYPE', { accepted: POSTER_TYPES })
  return runProcessing(async () => {
    await imageHandler.inspect(path, mimeType)
    return normalizePoster(path)
  })
}

/**
 * Pochette retirée d'un son à sa préparation (DA6) : affiche du média **s'il n'en a pas**, normalisée comme une
 * affiche envoyée, enregistrée par une écriture conditionnelle (même version, même fichier, toujours sans
 * affiche, hors corbeille) **sans nouvelle version** (première affiche) ; `metadata.prepared` reçoit `poster`.
 * Un échec (image illisible, file pleine, stockage) laisse le son sans affiche : journalisé, jamais une erreur.
 * Renvoie true si l'affiche a été enregistrée ; l'appelant invalide les caches et relit le média.
 */
async function attachCover(media: Media, cover: Buffer): Promise<boolean> {
  if (media.posterKey || media.kind !== 'AUDIO') return false
  let key: string | null = null
  try {
    const file = await temporaryCopy(Readable.from([cover]), 'cover')
    let poster: Awaited<ReturnType<typeof normalizePoster>>
    try {
      poster = await normalizedPosterImage(file.path)
    }
    finally {
      await file.cleanup()
    }
    const storage = await useMediaStorage()
    key = posterKey(media.id)
    await storage.put(key, Readable.from(poster.data), { contentType: 'image/jpeg', size: poster.data.length })
    const metadata = (media.metadata ?? {}) as Record<string, unknown>
    const prepared = new Set(Array.isArray(metadata.prepared) ? metadata.prepared as string[] : [])
    prepared.add('poster')
    const prisma = await usePrisma()
    const { count } = await prisma.media.updateMany({
      where: { id: media.id, version: media.version, storageKey: media.storageKey, posterKey: null, deletedAt: null },
      data: {
        posterKey: key,
        posterWidth: poster.width,
        posterHeight: poster.height,
        posterSize: poster.data.length,
        posterTime: null,
        metadata: { ...metadata, prepared: AUDIO_PREPARATIONS.filter(operation => prepared.has(operation)) } as Prisma.InputJsonValue,
      },
    })
    if (count === 1) return true
    await storage.delete(key)
    return false
  }
  catch (error) {
    log.warn('media.cover.failed', { mediaId: media.id }, error)
    if (key) {
      const written = key
      await deleteQuietly(media.id, 'poster', async () => (await useMediaStorage()).delete(written))
    }
    return false
  }
}

/** Après le nouveau fichier d'un son : sa pochette devient l'affiche s'il n'en a pas (`attachCover`). */
async function withCover(media: MediaWithUploader, cover: Buffer | null): Promise<MediaWithUploader> {
  if (!cover || !await attachCover(media, cover)) return media
  await mediaChanged([media.id], spaceOfMedia(media))
  const updated = await findMediaOrFail(media.id)
  pregenerateVariants(updated)
  return updated
}

/**
 * Image d'affiche d'une vidéo ou d'un son (fichier reçu : une image) : normalisée en JPEG dans la file des
 * traitements (orientation, 3840 px au plus, métadonnées retirées), puis source de l'aperçu et des dérivés du
 * média. Première affiche : même version (aucun dérivé n'existait). Nouvelle affiche : nouvelle version, comme
 * le point d'intérêt (anciennes URL redirigées, dérivés de l'ancienne version supprimés) — sinon un cache
 * servirait l'ancienne image à la même URL. `time` : instant capturé (secondes, vidéo), null pour une image
 * envoyée, toujours null pour un son.
 */
export async function setMediaPoster(media: Media, upload: ReceivedUpload, time: number | null, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  requirePosterTarget(media)
  const poster = await normalizedPosterImage(upload.path)

  const storage = await useMediaStorage()
  const key = posterKey(media.id)
  await storage.put(key, Readable.from(poster.data), { contentType: 'image/jpeg', size: poster.data.length })
  const replacing = media.posterKey !== null
  const prisma = await usePrisma()
  const { count } = await prisma.media.updateMany({
    where: { id: media.id, version: media.version, posterKey: media.posterKey },
    data: {
      posterKey: key,
      posterWidth: poster.width,
      posterHeight: poster.height,
      posterSize: poster.data.length,
      posterTime: media.kind === 'VIDEO' ? time : null,
      ...(replacing ? { version: { increment: 1 } } : {}),
    },
  })
  if (count !== 1) {
    await storage.delete(key)
    throw mediaError(409, 'VERSION_CONFLICT')
  }
  if (replacing) {
    await deleteVersionVariants(media)
    await storage.delete(media.posterKey!)
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  const updated = await findMediaOrFail(media.id)
  await emitUpdated(media, ['poster'], actor)
  pregenerateVariants(updated)
  return updated
}

/** Retire l'affiche d'une vidéo ou d'un son : nouvelle version, dérivés et point d'intérêt supprimés. Sans affiche : rien. */
export async function removeMediaPoster(media: Media, actor: WebhookActor = SYSTEM_ACTOR): Promise<MediaWithUploader> {
  requirePosterTarget(media)
  if (!media.posterKey) return findMediaOrFail(media.id)
  const prisma = await usePrisma()
  const { count } = await prisma.media.updateMany({
    where: { id: media.id, version: media.version, posterKey: media.posterKey },
    data: { posterKey: null, posterWidth: null, posterHeight: null, posterSize: null, posterTime: null, focalX: null, focalY: null, version: { increment: 1 } },
  })
  if (count !== 1) throw mediaError(409, 'VERSION_CONFLICT')
  await deleteVersionVariants(media)
  const storage = await useMediaStorage()
  await storage.delete(media.posterKey)
  await mediaChanged([media.id], spaceOfMedia(media))
  await emitUpdated(media, media.focalX === null ? ['poster'] : ['poster', 'focalPoint'], actor)
  return findMediaOrFail(media.id)
}

/**
 * Rendus, paquets de streaming (phase D4) et état du traitement d'une vidéo ou d'un son vers sa copie (duplication,
 * § 31.3) : fichiers copiés côté stockage (CopyObject sous S3), lignes recréées (un paquet copié reçoit un
 * nouvel identifiant et un nouveau dossier) ; un fichier non copié est journalisé. Copie complète d'une vidéo
 * prête : « prête », sans calcul. Sinon, traitement actif : tâche propre à la copie, qui ne refait ni les
 * rendus ni les paquets copiés. Renvoie true si une tâche a été créée.
 */
async function copyProcessing(source: Media, copy: Pick<Media, 'id' | 'storageKey'>): Promise<boolean> {
  if (source.processingState === null) return false
  const prisma = await usePrisma()
  const storage = await useMediaStorage()
  const renditions = await prisma.mediaRendition.findMany({ where: { mediaId: source.id } })
  const copied: RenditionName[] = []
  for (const rendition of renditions) {
    const name = rendition.name as RenditionName
    if (!(name in RENDITION_FORMATS)) continue
    const key = renditionKey(copy.id, name, RENDITION_FORMATS[name].container)
    try {
      await storage.copy(rendition.storageKey, key)
      const { id: _id, mediaId: _mediaId, createdAt: _createdAt, storageKey: _storageKey, ...fields } = rendition
      await prisma.mediaRendition.create({ data: { ...fields, mediaId: copy.id, storageKey: key } })
      copied.push(name)
    }
    catch (error) {
      log.error('media.copy.rendition_failed', { rendition: name, mediaId: source.id, copyId: copy.id }, error)
      await storage.delete(key).catch(() => {})
    }
  }

  const streams = await prisma.mediaStream.findMany({ where: { mediaId: source.id } })
  const copiedStreams: StreamProtocol[] = []
  for (const stream of streams) {
    if (!isStreamProtocol(stream.protocol)) continue
    const prefix = streamPrefix(copy.id)
    try {
      const variants: StreamVariant[] = []
      for (const variant of parseStreamVariants(stream.variants)) {
        const fileKey = `${prefix}${variant.name}.mp4`
        const playlistKey = `${prefix}${variant.name}.m3u8`
        await storage.copy(variant.fileKey, fileKey)
        await storage.copy(variant.playlistKey, playlistKey)
        variants.push({ ...variant, fileKey, playlistKey })
      }
      await prisma.mediaStream.create({
        data: {
          mediaId: copy.id,
          protocol: stream.protocol,
          duration: stream.duration,
          segmentDuration: stream.segmentDuration,
          variants: variants as unknown as Prisma.InputJsonValue,
          storagePrefix: prefix,
        },
      })
      copiedStreams.push(stream.protocol)
    }
    catch (error) {
      log.error('media.copy.stream_failed', { protocol: stream.protocol, mediaId: source.id, copyId: copy.id }, error)
      await storage.deletePrefix(prefix).catch(() => {})
    }
  }

  const complete = source.processingState === 'READY' && copied.length === renditions.length && copiedStreams.length === streams.length
  const queue = !complete && await videoProcessingActive()
  const state: ProcessingStateValue = complete
    ? 'READY'
    : queue || source.processingState === 'PROCESSING' ? 'PENDING' : source.processingState
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.media.updateMany({ where: { id: copy.id }, data: { processingState: state } })
    if (queue) await enqueueJob(tx, { mediaId: copy.id, sourceKey: copy.storageKey, priority: jobPriority(source.kind, source.metadata), renditions: copied, streams: copiedStreams }, now)
  }, JOB_TRANSACTION)
  return queue
}

/** Copie l'affiche d'une vidéo vers sa copie (duplication) ; un échec laisse la copie sans affiche (journalisé). */
async function copyPoster(source: Media, copy: MediaWithUploader): Promise<MediaWithUploader> {
  const storage = await useMediaStorage()
  const key = posterKey(copy.id)
  try {
    await storage.copy(source.posterKey!, key)
    const prisma = await usePrisma()
    return await prisma.media.update({
      where: { id: copy.id },
      data: { posterKey: key, posterWidth: source.posterWidth, posterHeight: source.posterHeight, posterSize: source.posterSize, posterTime: source.posterTime },
      include: MEDIA_INCLUDE,
    })
  }
  catch (error) {
    log.error('media.copy.poster_failed', { mediaId: source.id, copyId: copy.id }, error)
    await storage.delete(key).catch(() => {})
    return copy
  }
}

/** Champ `time` d'un envoi d'affiche : secondes de la vidéo (image capturée), absent = image envoyée. 400 si invalide. */
export function posterTimeField(raw: string | undefined, duration: number | null): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || (duration !== null && value > duration + 1)) {
    throw createError({ statusCode: 400, statusMessage: 'The "time" field must be a number of seconds within the video.' })
  }
  return Math.round(value * 1000) / 1000
}

// ─── Traitement des vidéos (phase D3) : état, tâches ─────────────────────────

/**
 * État de traitement écrit dans la transaction d'une transition de tâche (video-processing/jobs.ts) :
 * seulement si le fichier du média est toujours celui de la tâche et hors corbeille.
 */
const writeProcessingState: MediaStateWrite = async (tx, target, state) => {
  const { count } = await tx.media.updateMany({
    where: { id: target.mediaId, storageKey: target.sourceKey, deletedAt: null },
    data: { processingState: state },
  })
  return count === 1
}

/** Après des transitions : caches et révisions des espaces des médias (relus : un média peut avoir changé d'espace entre-temps). */
async function processingChanged(ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return
  const prisma = await usePrisma()
  const rows = await prisma.media.findMany({ where: { id: { in: unique } }, select: { projectId: true } })
  await mediaChanged(unique, ...rows.map(spaceOfMedia))
}

/**
 * Fin d'un traitement vidéo pour les webhooks (auteur système), dans le processus qui exécute la tâche. Le résumé
 * d'erreur est celui de la tâche, tronqué comme en base.
 */
async function emitProcessingEvents(ids: readonly string[], type: 'media.processing.completed' | 'media.processing.failed', error?: { code: string, detail: string | null }): Promise<void> {
  const prisma = await usePrisma()
  const rows = await prisma.media.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, projectId: true } })
  await emitMediaEvents(rows.map(row => ({ type, mediaId: row.id, projectId: row.projectId, actor: SYSTEM_ACTOR, ...(error ? { error: { code: error.code, detail: error.detail?.slice(0, 191) ?? null } } : {}) })))
}

/** État de traitement d'un média, si son fichier est toujours `sourceKey` (et hors corbeille). false sinon. */
export async function setProcessingState(mediaId: string, state: ProcessingStateValue, sourceKey: string): Promise<boolean> {
  const prisma = await usePrisma()
  const written = await writeProcessingState(prisma, { mediaId, sourceKey }, state)
  if (written) await processingChanged([mediaId])
  return written
}

/** Prend la prochaine tâche prête pour ce processus ; le média passe « en cours ». */
export async function claimProcessingJob(workerId: string): Promise<JobLease | null> {
  const lease = await claimNextJob(await usePrisma(), workerId, new Date(), writeProcessingState)
  if (lease) await processingChanged([lease.mediaId])
  return lease
}

/** Tâche réussie : média « prêt » (avertissements dans `result`). */
export async function completeProcessingJob(lease: JobLease, result: JobResult): Promise<boolean> {
  const done = await completeJob(await usePrisma(), lease, new Date(), result, writeProcessingState)
  if (done) {
    await processingChanged([lease.mediaId])
    await emitProcessingEvents([lease.mediaId], 'media.processing.completed')
  }
  return done
}

/** Essai en échec : nouvel essai différé (« en attente ») ou échec définitif (« en échec »). */
export async function failProcessingJob(lease: JobLease, failure: JobFailure, result: JobResult): Promise<FailOutcome> {
  const outcome = await failJob(await usePrisma(), lease, new Date(), failure, result, writeProcessingState)
  if (outcome !== 'lost') await processingChanged([lease.mediaId])
  if (outcome === 'failed') await emitProcessingEvents([lease.mediaId], 'media.processing.failed', { code: failure.code, detail: failure.detail })
  return outcome
}

/** Tâche rendue à la file sans compter d'essai (arrêt du processus) : média « en attente ». */
export async function releaseProcessingJob(lease: JobLease, result: JobResult): Promise<boolean> {
  const released = await releaseJob(await usePrisma(), lease, new Date(), result, writeProcessingState)
  if (released) await processingChanged([lease.mediaId])
  return released
}

/** Baux échus (processus arrêté net) : tâches reprises ou en échec définitif. */
export async function reapProcessingJobs(): Promise<ReapedJob[]> {
  const reaped = await reapExpiredLeases(await usePrisma(), new Date(), writeProcessingState)
  await processingChanged(reaped.map(job => job.mediaId))
  const failed = reaped.filter(job => job.outcome === 'failed').map(job => job.mediaId)
  if (failed.length) await emitProcessingEvents(failed, 'media.processing.failed', { code: 'CONVERSION_FAILED', detail: LEASE_EXPIRED_DETAIL })
  return reaped
}

/** Rattrapage au démarrage : médias « en attente » sans tâche active (base restaurée). Renvoie leur nombre. */
export async function catchUpProcessing(): Promise<number> {
  const caught = await catchUpJobs(await usePrisma(), new Date(), writeProcessingState)
  await processingChanged(caught)
  if (caught.length > 0) notifyJobQueued()
  return caught.length
}

/**
 * Relance du traitement d'une vidéo ou d'un son (« Relancer » : échec, ou rendus à refaire avec d'autres réglages ;
 * première fois pour un média envoyé avant le traitement) : tâche active annulée, nouvelle tâche pour le fichier
 * actuel, qui refait les rendus existants (un rendu remplacé change la version). 422 KIND_MISMATCH pour une image
 * ou un son qui n'a besoin d'aucun rendu, 409 IN_TRASH, 409 PROCESSING_DISABLED si le traitement est inactif.
 */
export async function requestProcessing(media: Media, options: { priority?: number } = {}): Promise<MediaWithUploader> {
  // Son déjà passé par la file (échec sous un autre réglage) : relance admise, elle le ramène à « prêt ».
  if (!isProcessedKind(media.kind) || (media.processingState === null && !needsProcessing(media))) {
    throw mediaError(422, 'KIND_MISMATCH', { detail: 'Only videos, and audio files that need a compatible version, are processed.' })
  }
  if (media.deletedAt) throw mediaError(409, 'IN_TRASH')
  if (!await videoProcessingActive()) throw mediaError(409, 'PROCESSING_DISABLED')
  const prisma = await usePrisma()
  const now = new Date()
  const queued = await prisma.$transaction(async (tx) => {
    const { count } = await tx.media.updateMany({
      where: { id: media.id, storageKey: media.storageKey, deletedAt: null },
      data: { processingState: 'PENDING' },
    })
    if (count !== 1) return false
    await cancelActiveJobs(tx, media.id, now)
    await enqueueJob(tx, { mediaId: media.id, sourceKey: media.storageKey, priority: jobPriority(media.kind, media.metadata, options.priority ?? 0) }, now)
    return true
  }, JOB_TRANSACTION)
  if (!queued) throw mediaError(409, 'VERSION_CONFLICT')
  await mediaChanged([media.id], spaceOfMedia(media))
  notifyJobQueued()
  return findMediaOrFail(media.id)
}

/** Vidéo, ou son auquel un rendu AAC sert d'après le réglage actuel (audio-plan.ts). */
function needsProcessing(media: Pick<Media, 'kind' | 'metadata'>): boolean {
  return media.kind !== 'AUDIO' || audioRenditionUseful(audioMetadata(media.metadata), useVideoProcessingSettings().audioRendition)
}

/** Médias existants traités par lot de… */
const BACKFILL_BATCH = 200

/**
 * Vidéo prête à compléter par le streaming (phase D4, DD50) : la règle actuelle (NUXT_VIDEO_HLS, durée,
 * définitions, hls.ts `streamingRungs`) en prévoit un, d'après les dimensions et la durée enregistrées.
 * Le plan de la tâche refait ce calcul d'après ffprobe : au pire, une tâche qui ne fait rien.
 */
export function streamingMissing(
  settings: Parameters<typeof streamingRungs>[0],
  media: Pick<Media, 'width' | 'height' | 'duration'>,
): boolean {
  if (!media.width || !media.height) return false
  return streamingRungs(settings, { width: media.width, height: media.height }, media.duration) !== null
}

/** Médias lus au plus pour une estimation de « Réglages » (au-delà : nombre minoré, sans erreur). */
const ESTIMATE_LIMIT = 50_000

/** Nombre et durée totale (s) des médias retenus. */
function estimate(rows: readonly { duration: number | null }[]): { count: number, totalDuration: number } {
  return { count: rows.length, totalDuration: Math.round(rows.reduce((sum, row) => sum + (row.duration ?? 0), 0) * 1000) / 1000 }
}

/**
 * Sons jamais traités auxquels un rendu AAC sert (audio A2), pour l'estimation de « Traiter les médias existants ».
 * La règle dépend des métadonnées (JSON) : filtrée ici, pas en base.
 */
export async function audioBackfillCandidates(): Promise<{ count: number, totalDuration: number }> {
  const prisma = await usePrisma()
  const rows = await prisma.media.findMany({
    where: { kind: 'AUDIO', processingState: null, deletedAt: null },
    select: { kind: true, metadata: true, duration: true },
    take: ESTIMATE_LIMIT,
  })
  return estimate(rows.filter(needsProcessing))
}

/**
 * Vidéos prêtes sans paquet que la règle actuelle du streaming couvre (phase D4, `streamingMissing`) : nombre et
 * durée totale, pour l'estimation de « Traiter les médias existants ». Zéro quand le streaming est désactivé.
 */
export async function streamingBackfillCandidates(): Promise<{ count: number, totalDuration: number }> {
  const settings = useVideoProcessingSettings()
  if (settings.hls === 'off') return { count: 0, totalDuration: 0 }
  const prisma = await usePrisma()
  const rows = await prisma.media.findMany({
    where: { kind: 'VIDEO', processingState: 'READY', deletedAt: null, streams: { none: {} } },
    select: { width: true, height: true, duration: true },
    take: ESTIMATE_LIMIT,
  })
  return estimate(rows.filter(row => streamingMissing(settings, row)))
}

/**
 * « Traiter les médias existants » : une tâche de priorité basse (BACKFILL_PRIORITY, après les envois
 * récents) pour chaque vidéo jamais traitée (`processingState` null), hors corbeille, puis (phase D4) pour
 * chaque vidéo **prête sans paquet de streaming** alors que la règle actuelle en prévoit un (`streamingMissing`) :
 * sa tâche ne refait pas les rendus existants (ni l'affiche, ni les réécritures déjà faites), et enfin pour chaque
 * son jamais traité auquel un rendu AAC sert (audio A2). Chaque média est
 * pris par une écriture conditionnelle (toujours dans le même état, même fichier) : deux demandes simultanées
 * ne créent pas deux tâches. 409 PROCESSING_DISABLED si le traitement est inactif. Renvoie le nombre de
 * tâches créées ; `progress.count` le suit pendant la boucle : une écriture qui échoue en route (base
 * indisponible) laisse les tâches déjà créées, que l'appelant peut encore journaliser. Elles sont
 * annoncées dans tous les cas (caches, révisions, boucle de traitement).
 */
export async function backfillProcessing(progress: { count: number } = { count: 0 }): Promise<{ count: number }> {
  if (!await videoProcessingActive()) throw mediaError(409, 'PROCESSING_DISABLED')
  const prisma = await usePrisma()
  const settings = useVideoProcessingSettings()
  const changed: string[] = []
  const skipped: string[] = []
  try {
    for (let round = 0; round < 10_000; round++) {
      const batch = await prisma.media.findMany({
        where: { kind: 'VIDEO', processingState: null, deletedAt: null, ...(skipped.length > 0 ? { id: { notIn: skipped } } : {}) },
        select: { id: true, storageKey: true, metadata: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: BACKFILL_BATCH,
      })
      for (const media of batch) {
        const now = new Date()
        const queued = await prisma.$transaction(async (tx) => {
          const { count } = await tx.media.updateMany({
            where: { id: media.id, storageKey: media.storageKey, processingState: null, deletedAt: null },
            data: { processingState: 'PENDING' },
          })
          if (count !== 1) return false
          await enqueueJob(tx, { mediaId: media.id, sourceKey: media.storageKey, priority: jobPriority('VIDEO', media.metadata, BACKFILL_PRIORITY) }, now)
          return true
        }, JOB_TRANSACTION)
        ;(queued ? changed : skipped).push(media.id)
        progress.count = changed.length
      }
      if (batch.length < BACKFILL_BATCH) break
    }
    // Vidéos prêtes sans streaming : parcours par identifiant croissant (les vidéos écartées, souvent
    // nombreuses — trop courtes —, ne vont pas dans une liste d'exclusion : SQLite borne les paramètres).
    let after: string | null = null
    for (let round = 0; settings.hls !== 'off' && round < 10_000; round++) {
      const batch: Pick<Media, 'id' | 'storageKey' | 'metadata' | 'width' | 'height' | 'duration'>[] = await prisma.media.findMany({
        where: { kind: 'VIDEO', processingState: 'READY', deletedAt: null, streams: { none: {} }, ...(after ? { id: { gt: after } } : {}) },
        select: { id: true, storageKey: true, metadata: true, width: true, height: true, duration: true },
        orderBy: { id: 'asc' },
        take: BACKFILL_BATCH,
      })
      for (const media of batch) {
        after = media.id
        if (!streamingMissing(settings, media)) continue
        const now = new Date()
        const queued = await prisma.$transaction(async (tx) => {
          const { count } = await tx.media.updateMany({
            where: { id: media.id, storageKey: media.storageKey, processingState: 'READY', deletedAt: null },
            data: { processingState: 'PENDING' },
          })
          if (count !== 1) return false
          const renditions = await tx.mediaRendition.findMany({ where: { mediaId: media.id }, select: { name: true } })
          await enqueueJob(tx, {
            mediaId: media.id,
            sourceKey: media.storageKey,
            priority: jobPriority('VIDEO', media.metadata, BACKFILL_PRIORITY),
            renditions: renditions.map(rendition => rendition.name).filter(isRenditionName),
          }, now)
          return true
        }, JOB_TRANSACTION)
        if (queued) changed.push(media.id)
        progress.count = changed.length
      }
      if (batch.length < BACKFILL_BATCH) break
    }
    // Sons : même parcours par identifiant, la plupart (MP3, M4A) n'ayant besoin de rien.
    after = null
    for (let round = 0; round < 10_000; round++) {
      const batch: Pick<Media, 'id' | 'kind' | 'storageKey' | 'metadata'>[] = await prisma.media.findMany({
        where: { kind: 'AUDIO', processingState: null, deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
        select: { id: true, kind: true, storageKey: true, metadata: true },
        orderBy: { id: 'asc' },
        take: BACKFILL_BATCH,
      })
      for (const media of batch) {
        after = media.id
        if (!needsProcessing(media)) continue
        const now = new Date()
        const queued = await prisma.$transaction(async (tx) => {
          const { count } = await tx.media.updateMany({
            where: { id: media.id, storageKey: media.storageKey, processingState: null, deletedAt: null },
            data: { processingState: 'PENDING' },
          })
          if (count !== 1) return false
          await enqueueJob(tx, { mediaId: media.id, sourceKey: media.storageKey, priority: jobPriority(media.kind, media.metadata, BACKFILL_PRIORITY) }, now)
          return true
        }, JOB_TRANSACTION)
        if (queued) changed.push(media.id)
        progress.count = changed.length
      }
      if (batch.length < BACKFILL_BATCH) break
    }
  }
  finally {
    if (changed.length > 0) {
      notifyJobQueued()
      await processingChanged(changed)
    }
  }
  return { count: changed.length }
}

// ─── Traitement des vidéos (phase D3) : écritures du processus de travail ────

/** Taille et empreinte SHA-256 d'un fichier local (sortie de ffmpeg), en une lecture. */
async function fileDigest(path: string): Promise<{ size: number, checksum: string }> {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    size += (chunk as Buffer).length
    hash.update(chunk as Buffer)
  }
  return { size, checksum: hash.digest('hex') }
}

/** Sortie de ffmpeg présentée comme un fichier reçu (même chemin d'analyse et de préparation qu'un envoi). */
async function localUpload(path: string, filename: string): Promise<ReceivedUpload> {
  const { size, checksum } = await fileDigest(path)
  return { path, size, checksum, filename, fields: {}, cleanup: async () => {} }
}

/**
 * Écriture d'un résultat de tâche : bail renouvelé en premier (« écriture d'abord », jobs.ts), puis
 * écriture du média conditionnée à son fichier (`storageKey` = celui de la tâche) et hors corbeille.
 * Lève JobLost si l'une ou l'autre n'a rien écrit.
 */
async function writeJobResult(lease: JobLease, data: Prisma.MediaUncheckedUpdateManyInput, extraWhere: Prisma.MediaWhereInput = {}): Promise<boolean> {
  const prisma = await usePrisma()
  const now = new Date()
  const outcome = await prisma.$transaction(async (tx) => {
    if (!await renewLease(tx, lease, now)) return 'lost' as const
    const { count } = await tx.media.updateMany({ where: { id: lease.mediaId, storageKey: lease.sourceKey, deletedAt: null, ...extraWhere }, data })
    return count === 1 ? 'ok' as const : 'unchanged' as const
  }, JOB_TRANSACTION)
  if (outcome === 'lost') throw new JobLost()
  return outcome === 'ok'
}

/**
 * Résultat de l'analyse ffprobe (étape `probe`), sans nouvelle version (rien de servi ne change) :
 *   - format converti (MKV, AVI…, inconnu jusque-là) : dimensions affichées, durée, codecs, son, rotation,
 *     débit, courbe HDR ; `playback` reste `none` (l'original n'est jamais proposé à `<video>`) ;
 *   - MP4, MOV, WebM : courbe HDR seulement (le lecteur de D1 ne lit pas les couleurs).
 * Lève JobLost si la tâche ou son fichier ont changé. Renvoie le média relu (ou tel quel si rien ne change).
 */
export async function applyProbeResult(media: Media, lease: JobLease, probe: ProbeResult): Promise<Media> {
  const metadata = videoMetadata(media.metadata)
  const video = probe.video
  if (!metadata || !video) return media
  let data: Prisma.MediaUncheckedUpdateManyInput
  if (isConvertedContainer(metadata.container)) {
    const duration = probe.duration
    const next: VideoMetadata = {
      ...metadata,
      videoCodec: video.codec,
      audioCodec: probe.audio?.codec ?? null,
      codecs: null,
      hasAudio: probe.audio !== null,
      rotation: video.rotation,
      bitrate: probe.bitrate ?? (duration ? Math.round(media.size * 8 / duration) : null),
      playback: 'none',
      hdr: video.hdr,
    }
    data = { width: video.width, height: video.height, duration, metadata: next as unknown as Prisma.InputJsonValue }
  }
  else {
    if (metadata.hdr === video.hdr) return media
    data = { metadata: { ...metadata, hdr: video.hdr } as unknown as Prisma.InputJsonValue }
  }
  if (!await writeJobResult(lease, data)) throw new JobLost('Fichier du média remplacé pendant l\'analyse.')
  await mediaChanged([media.id], spaceOfMedia(media))
  return findMediaOrFail(media.id)
}

/**
 * Même étape pour un son (audio A2) : un format converti, inconnu jusque-là, reçoit sa durée, son codec, sa fréquence,
 * ses canaux et la présence de balises, gardées dans l'original (`metadataKept` : la fiche avertit) ; `playback`
 * reste `none`. Les formats lus tels quels ont déjà été analysés à l'envoi : rien ne change.
 */
export async function applyAudioProbeResult(media: Media, lease: JobLease, probe: AudioFileProbe): Promise<Media> {
  const metadata = audioMetadata(media.metadata)
  if (!metadata || !probe.audio || !isConvertedAudioContainer(metadata.container)) return media
  const next = probedAudioMetadata(metadata, probe, media.size)
  if (!await writeJobResult(lease, { duration: probe.duration, metadata: next as unknown as Prisma.InputJsonValue })) throw new JobLost('Fichier du média remplacé pendant l\'analyse.')
  await mediaChanged([media.id], spaceOfMedia(media))
  return findMediaOrFail(media.id)
}

/** Durée d'un son corrigée d'après son rendu AAC (audio-plan.ts) ; vide : rien à corriger, ou rendu d'une vidéo. */
function correctedDuration(media: Media, name: RenditionName, duration: number | null): Prisma.MediaUncheckedUpdateManyInput {
  const metadata = name === 'aac' ? audioMetadata(media.metadata) : null
  const corrected = metadata && renditionDuration({ metadata, duration: media.duration, size: media.size }, duration)
  return corrected ? { duration: corrected.duration, metadata: corrected.metadata as unknown as Prisma.InputJsonValue } : {}
}

/** Caractéristiques d'un rendu vérifié, telles qu'elles sont enregistrées. */
export interface RenditionFile {
  /** null pour un son. */
  width: number | null
  height: number | null
  duration: number | null
  /** Chaîne RFC 6381, ou codecs connus séparés par une virgule. */
  codecs: string
  bitrate: number | null
}

/**
 * Réécriture sans perte d'une vidéo par sa tâche (§ 32.1, DD28 : retrait des pistes de métadonnées,
 * réparation d'un WebM) : la sortie de ffmpeg remplace l'original par le même chemin qu'« Optimiser » —
 * réanalyse par le lecteur de D1, préparation de D2 (liste de ce qui est conservé, « faststart »),
 * nouvelle version, anciennes URL redirigées, ancien original supprimé. Les métadonnées gardent la courbe
 * HDR et la liste des réécritures. La tâche continue sur le nouveau fichier : `lease.sourceKey` est mis à
 * jour. Une version changée entre-temps sans nouveau fichier (affiche, point d'intérêt) est relue et
 * l'écriture refaite ; un autre fichier, la corbeille ou le bail perdu lèvent JobLost.
 */
export async function commitRewrittenFile(
  media: Media,
  outputPath: string,
  options: { lease: JobLease, rewrite: VideoRewrite, hdr: VideoHdrTransfer | null },
): Promise<MediaWithUploader> {
  const { lease } = options
  const upload = await localUpload(outputPath, media.originalName)
  // Même type que l'original (ffmpeg écrit le même conteneur) : tout autre résultat est une sortie fautive.
  const analyzed = await analyzeUpload(upload, { acceptedTypes: [media.mimeType] })
  if (analyzed.kind !== media.kind) throw mediaError(422, 'KIND_MISMATCH')
  const prepared = await prepareOriginal(upload, analyzed)
  const stored = await storeOriginal(upload, analyzed, prepared)
  const storage = await useMediaStorage()
  try {
    const data = fileData(upload, analyzed, stored)
    data.metadata = withProcessingMetadata(stored.inspected.metadata, videoMetadata(media.metadata), { hdr: options.hdr, rewrite: options.rewrite }) as Prisma.InputJsonValue
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await findMedia(media.id)
      if (!current || current.deletedAt || current.storageKey !== lease.sourceKey) throw new JobLost('Fichier du média remplacé pendant la réécriture.')
      const outcome = await commitFile(current, data, { carry: lease })
      if (outcome.status === 'lost') throw new JobLost()
      if (outcome.status === 'ok') {
        lease.sourceKey = data.storageKey
        return await afterNewFile(current, outcome)
      }
    }
    throw mediaError(409, 'VERSION_CONFLICT')
  }
  catch (error) {
    // Fichier jamais enregistré (la clé n'est référencée qu'après validation) : supprimé.
    if (lease.sourceKey !== stored.key) await storage.delete(stored.key).catch(() => {})
    throw error
  }
}

/**
 * Rendu produit par une tâche (§ 34, DD33), déjà vérifié par le lecteur de D1 ou d'A1 (`file`) : fichier écrit
 * dans le stockage, puis, en une transaction (bail d'abord), ligne `MediaRendition` créée ou remplacée si
 * le fichier du média est toujours celui de la tâche. Remplacer un rendu existant (relance avec d'autres
 * réglages) change la version : jamais de nouveaux octets à une URL déjà mise en cache ; les dérivés de
 * l'ancienne version et l'ancien fichier du rendu sont supprimés. Un rendu qui n'existait pas ne change
 * pas la version. Échec ou JobLost : le nouveau fichier est supprimé.
 */
export async function saveRendition(media: Media, lease: JobLease, name: RenditionName, outputPath: string, file: RenditionFile): Promise<MediaWithUploader> {
  const format = RENDITION_FORMATS[name]
  const { size, checksum } = await fileDigest(outputPath)
  const duration = file.duration ?? 0
  const fields = {
    container: format.container,
    mimeType: format.mimeType,
    codecs: file.codecs,
    width: file.width,
    height: file.height,
    duration,
    bitrate: file.bitrate ?? (duration > 0 ? Math.round(size * 8 / duration) : 0),
    size,
    checksum,
  }
  const storage = await useMediaStorage()
  const key = renditionKey(media.id, name, format.container)
  await storage.put(key, createReadStream(outputPath), { contentType: format.mimeType, size })
  const result: JobResult = { ...lease.result, renditions: [...new Set([...lease.result.renditions, name])] }
  const prisma = await usePrisma()
  const now = new Date()
  type Saved = { status: 'ok', previous: MediaRendition | null, oldVersion: number } | { status: 'lost' }
  let outcome: Saved
  try {
    outcome = await prisma.$transaction(async (tx): Promise<Saved> => {
      if (!await renewLease(tx, lease, now, resultData(result))) return { status: 'lost' }
      const previous = await tx.mediaRendition.findUnique({ where: { mediaId_name: { mediaId: media.id, name } } })
      const { count } = await tx.media.updateMany({
        where: { id: media.id, storageKey: lease.sourceKey, deletedAt: null },
        data: { ...correctedDuration(media, name, file.duration), ...(previous ? { version: { increment: 1 } } : { updatedAt: now }) },
      })
      if (count !== 1) return { status: 'lost' }
      if (previous) await tx.mediaRendition.update({ where: { id: previous.id }, data: { ...fields, storageKey: key, createdAt: now } })
      else await tx.mediaRendition.create({ data: { ...fields, mediaId: media.id, name, storageKey: key } })
      const current = await tx.media.findUnique({ where: { id: media.id }, select: { version: true } })
      return { status: 'ok', previous, oldVersion: (current?.version ?? 1) - (previous ? 1 : 0) }
    }, JOB_TRANSACTION)
  }
  catch (error) {
    await storage.delete(key).catch(() => {})
    throw error
  }
  if (outcome.status !== 'ok') {
    await storage.delete(key)
    throw new JobLost()
  }
  lease.result = result
  if (outcome.previous) {
    const previous = outcome.previous
    await deleteQuietly(media.id, `rendition ${name}`, () => storage.delete(previous.storageKey))
    await deleteQuietly(media.id, `variants v${outcome.oldVersion}`, () => deleteVersionVariants({ id: media.id, version: outcome.oldVersion }))
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  const updated = await findMediaOrFail(media.id)
  if (outcome.previous) pregenerateVariants(updated)
  return updated
}

/** Fichier d'un paquet de streaming produit par une tâche (phase D4), déjà vérifié par le pipeline. */
export interface StreamPackageFile {
  /** `1080p`… ou `audio` : nom des fichiers du paquet (`<nom>.mp4`, `<nom>.m3u8`). */
  name: string
  type: 'video' | 'audio'
  /** Fichier fMP4 local (sortie de ffmpeg). */
  path: string
  /** Liste canonique, réécrite par le pipeline (hls.ts, `writeMediaPlaylist`). */
  playlist: string
  width: number | null
  height: number | null
  frameRate: number | null
  codecs: string
  bandwidth: number
  averageBandwidth: number
  segments: number
}

export interface StreamPackageInput {
  protocol: StreamProtocol
  duration: number
  segmentDuration: number
  files: StreamPackageFile[]
}

/**
 * Paquet de streaming produit par une tâche (phase D4, DD42) : fichiers et listes écrits dans un **nouveau
 * dossier** du stockage, puis, en une transaction (bail d'abord), ligne `MediaStream` créée si le fichier du
 * média est toujours celui de la tâche. Un paquet existant (relance avec d'autres réglages) est **remplacé par
 * un nouveau** (autre identifiant, donc autres URL : jamais de nouveaux octets sous une URL déjà mise en cache)
 * et la version change, comme pour un rendu remplacé ; l'ancien dossier et les dérivés de l'ancienne version
 * sont supprimés ensuite. Un paquet qui n'existait pas ne change pas la version. Échec ou JobLost : le nouveau
 * dossier est supprimé.
 */
export async function saveStreamPackage(media: Media, lease: JobLease, input: StreamPackageInput): Promise<MediaWithUploader> {
  const storage = await useMediaStorage()
  const prefix = streamPrefix(media.id)
  const result: JobResult = { ...lease.result, streams: [...new Set([...lease.result.streams, input.protocol])] }
  const prisma = await usePrisma()
  type Saved = { status: 'ok', previous: MediaStream | null, oldVersion: number } | { status: 'lost' }
  let outcome: Saved
  try {
    const variants: StreamVariant[] = []
    for (const file of input.files) {
      const { size, checksum } = await fileDigest(file.path)
      const fileKey = `${prefix}${file.name}.mp4`
      const playlistKey = `${prefix}${file.name}.m3u8`
      await storage.put(fileKey, createReadStream(file.path), { contentType: file.type === 'audio' ? 'audio/mp4' : 'video/mp4', size })
      const playlist = Buffer.from(file.playlist, 'utf8')
      await storage.put(playlistKey, Readable.from(playlist), { contentType: HLS_PLAYLIST_TYPE, size: playlist.length })
      const { path: _path, playlist: _playlist, ...fields } = file
      variants.push({ ...fields, size, checksum, fileKey, playlistKey, playlistSize: playlist.length })
    }
    const now = new Date()
    outcome = await prisma.$transaction(async (tx): Promise<Saved> => {
      if (!await renewLease(tx, lease, now, resultData(result))) return { status: 'lost' }
      const previous = await tx.mediaStream.findUnique({ where: { mediaId_protocol: { mediaId: media.id, protocol: input.protocol } } })
      const { count } = await tx.media.updateMany({
        where: { id: media.id, storageKey: lease.sourceKey, deletedAt: null },
        data: previous ? { version: { increment: 1 } } : { updatedAt: now },
      })
      if (count !== 1) return { status: 'lost' }
      if (previous) await tx.mediaStream.delete({ where: { id: previous.id } })
      await tx.mediaStream.create({
        data: {
          mediaId: media.id,
          protocol: input.protocol,
          duration: input.duration,
          segmentDuration: input.segmentDuration,
          variants: variants as unknown as Prisma.InputJsonValue,
          storagePrefix: prefix,
        },
      })
      const current = await tx.media.findUnique({ where: { id: media.id }, select: { version: true } })
      return { status: 'ok', previous, oldVersion: (current?.version ?? 1) - (previous ? 1 : 0) }
    }, JOB_TRANSACTION)
  }
  catch (error) {
    await storage.deletePrefix(prefix).catch(() => {})
    throw error
  }
  if (outcome.status !== 'ok') {
    await storage.deletePrefix(prefix).catch(() => {})
    throw new JobLost()
  }
  lease.result = result
  if (outcome.previous) {
    const previous = outcome.previous
    await deleteQuietly(media.id, 'stream', () => storage.deletePrefix(previous.storagePrefix))
    await deleteQuietly(media.id, `variants v${outcome.oldVersion}`, () => deleteVersionVariants({ id: media.id, version: outcome.oldVersion }))
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  const updated = await findMediaOrFail(media.id)
  if (outcome.previous) pregenerateVariants(updated)
  return updated
}

/** Normalisation d'une affiche dans la file des traitements d'images ; file pleine : nouvel essai (5 au plus). */
async function normalizeServerPoster(path: string): Promise<Awaited<ReturnType<typeof normalizePoster>>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runProcessing(() => normalizePoster(path))
    }
    catch (error) {
      if ((error as { data?: { code?: string } } | null)?.data?.code !== 'SERVER_BUSY' || attempt >= 5) throw error
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }
}

/**
 * Affiche extraite par le serveur (§ 32.3, DD30), ou pochette d'un son converti (audio A2), seulement si le média
 * n'en a **aucune** : normalisée
 * comme une affiche envoyée (JPEG ≤ 3840 px, file des traitements d'images), puis enregistrée par une
 * écriture conditionnelle (toujours sans affiche, même fichier, hors corbeille), **sans nouvelle
 * version** (première affiche, DD18). Une affiche choisie entre-temps par l'utilisateur l'emporte : la
 * nôtre est supprimée, null est renvoyé. JobLost si la tâche a été perdue.
 */
export async function setServerPoster(media: Media, lease: JobLease, jpegPath: string, time: number | null): Promise<MediaWithUploader | null> {
  if (media.posterKey) return null
  const poster = await normalizeServerPoster(jpegPath)
  const storage = await useMediaStorage()
  const key = posterKey(media.id)
  await storage.put(key, Readable.from(poster.data), { contentType: 'image/jpeg', size: poster.data.length })
  let written: boolean
  try {
    written = await writeJobResult(
      lease,
      { posterKey: key, posterWidth: poster.width, posterHeight: poster.height, posterSize: poster.data.length, posterTime: time },
      { posterKey: null },
    )
  }
  catch (error) {
    await storage.delete(key).catch(() => {})
    throw error
  }
  if (!written) {
    await storage.delete(key)
    return null
  }
  await mediaChanged([media.id], spaceOfMedia(media))
  const updated = await findMediaOrFail(media.id)
  pregenerateVariants(updated)
  return updated
}
