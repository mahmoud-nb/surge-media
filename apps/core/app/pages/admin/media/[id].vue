<script setup lang="ts">
import { ArchiveRestore, ArrowLeft, AudioLines, Camera, Copy, Download, Film, FolderInput, ImageUp, Link2, Trash2 } from '@lucide/vue'
import { type ProcessingSnapshot, processingInProgress, useProcessingPoll } from '~/composables/useProcessingPoll'
import type { TagOption } from '~/composables/useTagLabels'
import { processingNeedsReload } from '~/utils/processing-view'
import { MEDIA_TEXT_MAX_LENGTH, mediaMetadataSchema } from '#shared/schemas/media'
import { type AudioMetadata, audioMetadata } from '#shared/utils/audio'
import { audioSnippet, videoSnippet } from '#shared/utils/snippets'
import { htmlTrackKind } from '#shared/utils/text-tracks'
import { codecLabel, videoMetadata } from '#shared/utils/video'
import { deliveryHeld } from '#shared/utils/video-processing'

// Accès décidé par l'espace du média (bibliothèque ou projet) : vérifié par l'API (404 sinon).
definePageMeta({ layout: 'admin' })

interface StatusMessage {
  variant: 'success' | 'error'
  message: string
}

const { t, locale } = useI18n()
const { errorFallback } = useDemoErrors()
const { tagErrorMessage } = useTagLabels()
const route = useRoute()
const { $api } = useNuxtApp()
const flash = useFlash()

const mediaId = computed(() => String(route.params.id))
const { data, error, refresh } = await useApiFetch(() => `/api/admin/media/${mediaId.value}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Media not found', fatal: true })
}
const { data: rules } = await useApiFetch('/api/admin/config/media')

const media = computed(() => data.value?.media)
// Aperçus pendant le chargement (§ 9) : l'image originale (boîte au rapport de l'image) et la pochette d'un son.
const originalEl = useTemplateRef<HTMLImageElement>('originalEl')
const originalPlaceholder = useLoadingPlaceholder(() => media.value?.placeholder, originalEl, () => media.value?.url, 'cover')
const coverEl = useTemplateRef<HTMLImageElement>('coverEl')
const coverPlaceholder = useLoadingPlaceholder(() => media.value?.placeholder, coverEl, () => media.value?.previewUrl)
const displayName = computed(() => media.value?.title || media.value?.originalName || '')
const inTrash = computed(() => Boolean(media.value?.deletedAt))

// ─── Vidéo (phase D : MP4/MOV préparés à l'envoi, traitement par ffmpeg en D3) ───

const isVideo = computed(() => media.value?.kind === 'VIDEO')
const video = computed(() => (isVideo.value ? videoMetadata(media.value?.metadata) : null))
const playerDescriptionId = useId()

// ─── Son (A1 : original préparé à l'envoi, .claude/architecture-audio.md § 11) ───

const isAudio = computed(() => media.value?.kind === 'AUDIO')
const audio = computed(() => (isAudio.value ? audioMetadata(media.value?.metadata) : null))
/** Vidéo ou son : lecteur, fond neutre, durée, affiche (la pochette d'un son), pistes de texte. */
const isTimed = computed(() => isVideo.value || isAudio.value)
/** Tâche en attente ou en cours (avancement suivi, « Optimiser » masqué, avertissements adaptés). */
const processingRunning = computed(() => isTimed.value && processingInProgress(media.value?.processingState))
/**
 * Tâche qui avance vraiment : en attente ou en cours, hors corbeille (la mise à la corbeille annule la
 * tâche et garde l'état ; la section « Traitement » la dit interrompue). Textes « en préparation ».
 */
const processingLive = computed(() => processingRunning.value && !inTrash.value)
const processingEnabled = computed(() => rules.value?.videoProcessing.active ?? false)
/** Rendu H.264 présent : la vidéo est lue partout, quel que soit le codec de l'original. */
const hasH264 = computed(() => media.value?.renditions.some(rendition => rendition.name === 'h264') ?? false)
/**
 * Rendu H.264 attendu de la tâche en cours pour une vidéo lue selon les navigateurs : traitement actif,
 * rendu permis (NUXT_VIDEO_RENDITION=never : formats convertis seulement) et durée dans la limite
 * (au-delà, la tâche échoue « trop longue » sans rendu).
 */
const h264Expected = computed(() => {
  const config = rules.value?.videoProcessing
  const duration = media.value?.duration ?? null
  if (!processingLive.value || !config?.active || config.rendition === 'never') return false
  return duration === null || duration <= config.maxDuration
})

// Rendu AAC d'un son (.claude/architecture-audio-a2.md § 10) : présent (lu partout, quel que soit l'original), utile
// d'après les réglages du serveur, ou attendu de la tâche en cours.
const hasAac = computed(() => media.value?.renditions.some(rendition => rendition.name === 'aac') ?? false)
const aacUseful = computed(() => audioRenditionUseful(audio.value, rules.value?.videoProcessing.audioRendition ?? 'auto'))
const aacExpected = computed(() => processingLive.value && processingEnabled.value && aacUseful.value)

const player = useTemplateRef<HTMLMediaElement>('player')
/**
 * Lecteur : `<source>` dans l'ordre de `sources` (rendus AV1 puis H.264, ou l'original lisible). Clé =
 * leurs adresses : le lecteur n'est recréé que si elles changent (rendu prêt, nouvelle version), pas à
 * chaque rechargement de la fiche (liens « admin » stables pendant une heure).
 * Changement pendant une lecture, ou quand le lecteur a le focus (rechargement par le suivi du
 * traitement) : reporté à la pause, à la fin ou à la sortie du focus, et repris au même moment de la
 * vidéo (même contenu : copie sans perte ou rendu) ; la lecture n'est pas coupée, le focus pas perdu.
 * Autre média, ou plus aucune source lisible : tout de suite.
 */
/** Type MIME d'une liste HLS (source du streaming adaptatif, phase D4). */
const HLS_TYPE = 'application/vnd.apple.mpegurl'

/**
 * Sources du lecteur : la liste principale du streaming en premier quand la vidéo en a une (lue nativement par
 * Safari, Chrome et Edge récents ; Firefox passe aux suivantes), puis les sources progressives.
 */
function playerSourceList(value: { sources: readonly { url: string, type: string }[], streaming: { url: string } | null } | null | undefined) {
  if (!value) return []
  return value.streaming ? [{ url: value.streaming.url, type: HLS_TYPE }, ...value.sources] : [...value.sources]
}

const playerSources = shallowRef(playerSourceList(media.value))
let playerMediaId = media.value?.id
/** Moment de la vidéo à reprendre dans le lecteur recréé (s), ou 0. */
let resumeAt = 0

function playerInUse(): boolean {
  const element = player.value
  return Boolean(element && ((!element.paused && !element.ended) || element === document.activeElement))
}

function sourcesSignature(sources: readonly { url: string }[]): string {
  return sources.map(source => source.url).join(' ')
}

function syncPlayerSources() {
  const value = media.value
  const next = playerSourceList(value)
  const sameMedia = value?.id === playerMediaId
  // Mêmes adresses : lecteur gardé tel quel.
  if (sameMedia && sourcesSignature(next) === sourcesSignature(playerSources.value)) return
  if (sameMedia && next.length > 0 && playerInUse()) return
  resumeAt = sameMedia && player.value && !player.value.ended ? player.value.currentTime : 0
  playerMediaId = value?.id
  playerSources.value = next
}
watch(() => [media.value?.sources, media.value?.streaming?.url], syncPlayerSources)

function onPlayerMetadata() {
  if (resumeAt > 0 && player.value) player.value.currentTime = resumeAt
  resumeAt = 0
}

const sourcesKey = computed(() => sourcesSignature(playerSources.value))
const playable = computed(() => playerSources.value.length > 0)
/**
 * Section « Traitement » : état connu, rendus, ou première fois proposée (traitement actif, droit d'écrire,
 * hors corbeille). Vidéo jamais traitée sans rien à proposer, ou son qui n'a pas besoin d'un rendu (MP3…) : pas de
 * section.
 */
const showProcessing = computed(() => {
  const value = media.value
  if (!isTimed.value || !value) return false
  if (value.processingState !== null || value.renditions.length > 0 || value.streaming !== null) return true
  return processingEnabled.value && canWrite.value && !inTrash.value && (isVideo.value || aacUseful.value)
})
/** MP4/MOV : seuls formats préparés (index en tête, métadonnées d'origine retirées). */
const preparable = computed(() => video.value?.container === 'mp4' || video.value?.container === 'mov')
const preparation = computed<readonly string[]>(() => rules.value?.videoPreparation ?? [])

/** État de la préparation : jamais examinée, rien à faire (ou impossible, pour un son), ou opérations faites. */
const preparationLabel = computed(() => {
  if (audio.value) {
    // Format converti : l'original est gardé tel quel, seule sa version AAC est lue.
    if (audio.value.playback === 'none') return t('media.audio.preparationValues.converted')
    const done = audio.value.prepared
    if (done === null) return t('media.audio.preparationValues.none')
    if (done.length === 0) return audio.value.metadataKept ? t('media.audio.preparationValues.kept') : t('media.audio.preparationValues.unchanged')
    return done.map(operation => t(`media.audio.preparationValues.${operation}`)).join(' · ')
  }
  const prepared = video.value?.prepared
  if (prepared === null || prepared === undefined) return t('media.detail.preparationValues.none')
  if (prepared.length === 0) return t('media.detail.preparationValues.unchanged')
  return prepared.map(operation => t(`media.detail.preparationValues.${operation}`)).join(' · ')
})

/**
 * Format converti pas encore analysé par le traitement (ou dont l'analyse a échoué) : codecs et son
 * inconnus — l'analyse de l'envoi n'en lit rien (« Vidéo : ? », « Sans son » seraient faux).
 */
const analysed = computed(() => video.value !== null && !(video.value.playback === 'none' && video.value.videoCodec === null))

/** Codecs lisibles (« Vidéo : H.264 », « Son : AAC » ou « Sans son »). */
const codecLines = computed(() => {
  const meta = video.value
  if (!meta) return []
  if (!analysed.value) return [t('media.detail.notAnalysed')]
  return [
    t('media.detail.videoTrack', { codec: codecLabel(meta.videoCodec) }),
    meta.audioCodec ? t('media.detail.audioTrack', { codec: codecLabel(meta.audioCodec) }) : t('media.detail.noAudio'),
  ]
})

interface MediaNotice {
  key: string
  variant: 'info' | 'warning'
  title: string
  text: string
}

/**
 * Points d'attention d'une vidéo : compatibilité (et rendu en préparation), format converti, pistes de
 * données de l'appareil, HDR, lieu de tournage, index, sous-titres, durée.
 */
const videoNotices = computed(() => {
  const meta = video.value
  const value = media.value
  if (!meta || !value) return []
  const notices: MediaNotice[] = []
  const add = (key: string, variant: MediaNotice['variant'], title: string, text: string) => notices.push({ key, variant, title, text })
  const codec = codecLabel(meta.videoCodec)
  // Format converti (MKV, AVI…) : jamais lu tel quel, seulement par son rendu H.264.
  if (meta.playback === 'none' && !hasH264.value) {
    if (value.processingState === 'FAILED') add('convertFailed', 'warning', t('media.video.notices.convertFailed.title'), t('media.video.notices.convertFailed.text'))
    else add('converting', 'info', t('media.video.notices.converting.title'), t('media.video.notices.converting.text'))
  }
  // Codec lu selon le navigateur : sans objet dès que le rendu H.264 existe, « en préparation » tant que
  // la tâche en cours doit le produire.
  if (meta.playback === 'variable' && !hasH264.value) {
    if (h264Expected.value) add('compatPending', 'info', t('media.video.notices.compatPending.title'), t('media.video.notices.compatPending.text', { codec }))
    else add('variable', 'warning', t('media.video.notices.variable.title'), t('media.video.notices.variable.text', { codec }))
  }
  // Pistes de données (positions GPS…) : diffusion retenue (503) jusqu'à leur retrait par le traitement,
  // puis l'avertissement disparaît (la réécriture les retire des métadonnées).
  if (meta.dataTracks.length > 0) {
    // Même règle que la diffusion (503 tant que le retrait est en attente ou en cours, traitement actif) ;
    // dans la corbeille, rien n'est servi ni retiré (tâche annulée).
    const held = !inTrash.value && rules.value ? deliveryHeld(value, rules.value.videoProcessing.mode) : false
    const exposed = value.visibility === 'PUBLIC' && !inTrash.value
    const text = held
      ? t(value.visibility === 'PUBLIC' ? 'media.video.notices.dataTracks.held' : 'media.video.notices.dataTracks.heldPrivate')
      : value.processingState === 'FAILED' ? t('media.video.notices.dataTracks.failed') : t('media.video.notices.dataTracks.text')
    add('dataTracks', held || exposed ? 'warning' : 'info', t('media.video.notices.dataTracks.title'), text)
  }
  // HDR : couleurs converties en SDR pour le rendu, ou rendu fait sans conversion (filtres absents),
  // d'après la dernière tâche terminée, qui a produit le rendu présent. Tâche en attente, en cours ou en
  // échec : rien (rendu absent, ou fait par une tâche précédente avec d'autres réglages).
  const job = value.processing
  if (hasH264.value && job?.status === 'DONE') {
    if (job.warnings.includes('hdr_unconverted')) add('hdrUnconverted', 'warning', t('media.video.notices.hdrUnconverted.title'), t('media.video.notices.hdrUnconverted.text'))
    else if (job.warnings.includes('hdr_converted')) add('hdr', 'info', t('media.video.notices.hdr.title'), t('media.video.notices.hdr.text'))
  }
  if (meta.hasLocation) add('location', value.visibility === 'PUBLIC' ? 'warning' : 'info', t('media.video.notices.location.title'), t('media.video.notices.location.text'))
  // Envoyée avant la préparation automatique : l'appareil peut figurer dans le fichier.
  else if (canPrepare.value && preparation.value.includes('metadata')) add('device', 'info', t('media.video.notices.device.title'), t('media.video.notices.device.text'))
  if (meta.faststart === false) add('faststart', 'info', t('media.video.notices.faststart.title'), t('media.video.notices.faststart.text'))
  // Son sans sous-titres : WCAG 1.2.2 (sous-titres des contenus préenregistrés). Format converti pas
  // encore analysé : présence du son inconnue.
  if (analysed.value && meta.hasAudio && !value.textTracks.some(track => track.kind === 'SUBTITLES' || track.kind === 'CAPTIONS')) {
    add('captions', 'info', t('media.video.notices.captions.title'), t('media.video.notices.captions.text'))
  }
  // Format converti : durée inconnue jusqu'à l'analyse par le traitement (pas un défaut du fichier).
  if (value.duration === null) {
    if (meta.playback !== 'none') add('duration', 'info', t('media.video.notices.duration.title'), t('media.video.notices.duration.text'))
  }
  else if (meta.durationEstimated) add('estimated', 'info', t('media.video.notices.estimated.title'), t('media.video.notices.estimated.text'))
  return notices
})

/**
 * Navigateurs concernés par un son lu « selon le navigateur » (§ 2 de l'étude) : Safari pour l'Ogg (avant la 18.4)
 * et le WebM, Safari seul pour l'ALAC, presque aucun pour un WAV qui n'est pas en PCM entier.
 */
function variableReason(meta: AudioMetadata): 'ogg' | 'webm' | 'alac' | 'wav' | 'other' {
  if (meta.container === 'ogg' || meta.container === 'webm') return meta.container
  if (meta.audioCodec === 'alac') return 'alac'
  return meta.container === 'wav' ? 'wav' : 'other'
}

/**
 * Suite de l'avertissement « lecture variable » : la version AAC qui réglerait le problème, à demander ici (section
 * « Traitement »), ou possible une fois le traitement activé. Rien si les réglages du serveur n'en produisent pas.
 */
const variableRemedy = computed(() => {
  const config = rules.value?.videoProcessing
  if (!config || !aacUseful.value || inTrash.value) return ''
  if (!processingEnabled.value) return t('media.audio.notices.variable.enable')
  return canWrite.value ? t('media.audio.notices.variable.process') : ''
})

/**
 * Points d'attention d'un son (§ 11) : compatibilité (et version AAC en préparation), format converti, métadonnées
 * laissées dans le fichier (préparation impossible, ou désactivée à l'envoi), transcription absente (WCAG 1.2.1),
 * durée estimée.
 */
const audioNotices = computed(() => {
  const meta = audio.value
  const value = media.value
  if (!meta || !value) return []
  const notices: MediaNotice[] = []
  const add = (key: string, variant: MediaNotice['variant'], title: string, text: string) => notices.push({ key, variant, title, text })
  const codec = codecLabel(meta.audioCodec)
  // Format converti (AIFF, WMA…) : jamais lu tel quel, seulement par son rendu AAC.
  if (meta.playback === 'none' && !hasAac.value) {
    if (value.processingState === 'FAILED') add('convertFailed', 'warning', t('media.audio.notices.convertFailed.title'), t('media.audio.notices.convertFailed.text'))
    else add('converting', 'info', t('media.audio.notices.converting.title'), t('media.audio.notices.converting.text'))
  }
  // Lecture selon le navigateur : sans objet dès que le rendu AAC existe.
  if (meta.playback === 'variable' && !hasAac.value) {
    if (aacExpected.value) add('compatPending', 'info', t('media.audio.notices.compatPending.title'), t('media.audio.notices.compatPending.text', { codec }))
    else add('variable', 'warning', t('media.audio.notices.variable.title'), [t(`media.audio.notices.variable.${variableReason(meta)}`, { codec }), variableRemedy.value].filter(Boolean).join(' '))
  }
  // Métadonnées publiées avec le fichier : avertissement pour un son public, information sinon.
  const exposed = value.visibility === 'PUBLIC' && !inTrash.value ? 'warning' : 'info'
  if (meta.metadataKept) add('metadataKept', exposed, t('media.audio.notices.metadataKept.title'), meta.playback === 'none' ? t('media.audio.notices.metadataKept.converted') : t('media.audio.notices.metadataKept.text'))
  else if (meta.prepared === null && (meta.hasTags || meta.hasPicture)) {
    add('unprepared', exposed, t('media.audio.notices.metadataKept.title'), canPrepare.value ? t('media.audio.notices.metadataKept.unpreparedCanPrepare') : t('media.audio.notices.metadataKept.unprepared'))
  }
  if (!value.textTracks.some(track => track.kind === 'SUBTITLES' || track.kind === 'CAPTIONS')) {
    add('transcript', 'info', t('media.audio.notices.transcript.title'), t('media.audio.notices.transcript.text'))
  }
  if (value.duration !== null && meta.durationEstimated) add('estimated', 'info', t('media.audio.notices.estimated.title'), t('media.audio.notices.estimated.text'))
  return notices
})

/** À la place du lecteur : version AAC en préparation, format converti sans rendu, ou fichier non analysé. */
const audioUnplayable = computed(() => {
  if (aacExpected.value) return t('media.audio.placeholder.pending')
  return audio.value?.playback === 'none' ? t('media.audio.placeholder.unplayable') : t('media.audio.unplayable')
})

const notices = computed(() => (isAudio.value ? audioNotices.value : videoNotices.value))
/** Durée absente du fichier, estimée à l'analyse. */
const durationEstimated = computed(() => Boolean(video.value?.durationEstimated || audio.value?.durationEstimated))
/** Débit moyen d'une vidéo ou d'un son. */
const bitrate = computed(() => video.value?.bitrate ?? audio.value?.bitrate ?? null)
/** Fréquence d'échantillonnage (« 44,1 kHz », « 48 kHz »). */
const sampleRateLabel = computed(() => {
  const rate = audio.value?.sampleRate
  return rate ? t('media.detail.sampleRateValue', { rate: new Intl.NumberFormat(locale.value, { maximumFractionDigits: 3 }).format(rate / 1000) }) : null
})
/** Canaux (« Mono », « Stéréo », « 6 canaux »). */
const channelsLabel = computed(() => {
  const channels = audio.value?.channels
  if (!channels) return null
  if (channels === 1) return t('media.detail.channelValues.mono')
  return channels === 2 ? t('media.detail.channelValues.stereo') : t('media.detail.channelValues.many', { count: channels })
})

/** Source de l'aperçu et des dérivés : l'image elle-même, ou l'affiche d'une vidéo ou d'un son (sa pochette). */
const derivedSize = computed(() => {
  const value = media.value
  if (!value) return null
  if (hasPosterImage(value.kind)) return value.poster ? { width: value.poster.width, height: value.poster.height } : null
  return value.width && value.height ? { width: value.width, height: value.height } : null
})

/** Compte à l'origine de l'envoi ; sans compte, une application (clé d'API) ou un auteur supprimé. */
const uploaderName = computed(() => {
  const value = media.value
  if (value?.uploadedBy) return value.uploadedBy.name || value.uploadedBy.email
  return value?.uploadedByToken ? t('media.detail.apiUploader') : t('media.detail.unknownUploader')
})

useSeoMeta({ title: () => displayName.value || t('media.list.title') })

// ─── Espace et droits ────────────────────────────────────────────────────────

const space = computed(() => data.value?.space)
const project = computed(() => space.value?.project ?? null)
const scopes = computed<readonly string[]>(() => data.value?.scopes ?? [])
const canWrite = computed(() => scopes.value.includes('media:write'))
const canDelete = computed(() => scopes.value.includes('media:delete'))
/**
 * « Optimiser » : vidéo MP4/MOV jamais examinée (envoyée avant D2), préparation activée sur le serveur.
 * Masqué pendant un traitement : le nouveau fichier annulerait la tâche en cours.
 * « Préparer le son » (A1-3) : son jamais examiné (préparation désactivée à l'envoi), préparation active depuis ;
 * masqué lui aussi pendant un traitement.
 */
const canPrepare = computed(() => {
  if (!canWrite.value || inTrash.value) return false
  if (audio.value) return Boolean(rules.value?.audioPreparation) && audio.value.prepared === null && !processingRunning.value
  return preparable.value && preparation.value.length > 0 && video.value?.prepared === null && !processingRunning.value
})
const spaceLabel = computed(() => (project.value ? t('space.project', { name: project.value.name }) : t('space.library')))

/**
 * Liste d'où l'on vient (architecture-media-view.md, MV12) : `from=all` = page « Médias », tous les
 * médias ; `from=media` = page « Médias », espace du média ; sinon la page Médias du projet, ou la
 * bibliothèque dans la page « Médias ». Toute autre valeur de `from` est ignorée.
 */
const from = computed(() => (route.query.from === 'all' || route.query.from === 'media' ? route.query.from : null))
/** Liste de l'espace du média (dossier ou corbeille dans `query`). */
function spaceList(query: Record<string, string | undefined>) {
  if (project.value && !from.value) return { path: `/admin/projects/${project.value.id}/media`, query }
  return { path: '/admin/media', query: { space: project.value?.id ?? 'library', ...query } }
}
const backLink = computed(() => {
  if (inTrash.value) return spaceList({ status: 'trash' })
  if (from.value === 'all') return { path: '/admin/media' }
  return spaceList({ folder: media.value?.folderId ?? undefined })
})
const backLabel = computed(() => {
  if (inTrash.value) return t('media.detail.backToTrash')
  if (from.value === 'all') return t('media.detail.backToAll')
  return project.value ? t('media.detail.backToProject') : t('media.detail.backToList')
})

// Dossiers de l'espace du média (dossier affiché dans les informations, choix de rangement).
const { data: spaceFolders } = await useApiFetch('/api/admin/folders', { query: computed(() => ({ project: project.value?.id })) })
const spaceFolderIndex = computed(() => indexFolders(spaceFolders.value?.folders ?? []))
const folderPath = computed(() => (media.value?.folderId ? folderPathLabel(spaceFolderIndex.value, media.value.folderId) : ''))

// Barre latérale : la fiche d'un média de projet relève de la section Projets, sauf ouverte depuis la
// page « Médias » (`from`), dont le chemin suffit à signaler la section.
const section = useAdminSection()
watch([project, from], ([value, origin]) => {
  section.value = value && !origin ? '/admin/projects' : null
}, { immediate: true })
onBeforeUnmount(() => {
  section.value = null
})

// ─── Métadonnées ─────────────────────────────────────────────────────────────

const FIELD_IDS = { title: 'media-title', altText: 'media-alt', visibility: 'media-visibility', tagIds: 'media-tags' } as const
const form = reactive<{ title: string, altText: string, visibility: MediaVisibility | '', tagIds: string[] }>({ title: '', altText: '', visibility: '', tagIds: [] })
// Recopié seulement quand le média ou ces valeurs changent sur le serveur : le suivi du traitement et
// les rechargements qui ne les touchent pas (affiche, pistes, rendu prêt…) gardent la saisie en cours.
// Sources séparées : chaque valeur est comparée à la précédente (un nouvel objet `media` ne suffit pas).
watch([() => media.value?.id, () => media.value?.title, () => media.value?.altText, () => media.value?.visibility, () => media.value?.tags.map(tag => tag.id).join(',')], ([id, title, altText, visibility, tagIds]) => {
  if (id && visibility) Object.assign(form, { title: title ?? '', altText: altText ?? '', visibility, tagIds: tagIds ? tagIds.split(',') : [] })
}, { immediate: true })

// Étiquettes utilisables (architecture-tags.md) : globales, et celles du projet du média.
const { data: tagData } = await useApiFetch('/api/admin/tags', { query: computed(() => ({ project: media.value?.projectId ?? undefined })) })
const tagOptions = computed(() => (tagData.value?.tags ?? []) as TagOption[])
const tagsManageLink = computed(() => {
  if (!tagData.value?.canManage) return null
  return media.value?.projectId ? `/admin/projects/${media.value.projectId}/tags` : '/admin/tags'
})

const { validate, message, clear } = useFormValidation(mediaMetadataSchema, FIELD_IDS)
const saveStatus = ref<StatusMessage | null>(null)
const saving = ref(false)

async function save() {
  saveStatus.value = null
  const input = validate(form)
  if (!input) return
  saving.value = true
  try {
    await $api(`/api/admin/media/${mediaId.value}`, { method: 'PATCH', body: input })
    await refresh()
    link.value = null
    saveStatus.value = { variant: 'success', message: t('media.detail.saved') }
  }
  catch (error) {
    saveStatus.value = { variant: 'error', message: tagErrorMessage(error) }
  }
  finally {
    saving.value = false
  }
}

const visibilityOptions = computed(() => MEDIA_VISIBILITIES.map(value => ({
  value,
  label: t(`media.visibility.${value}.label`),
  description: t(`media.visibility.${value}.description`),
})))

// ─── Liens d'accès ───────────────────────────────────────────────────────────

const publicUrl = computed(() => data.value?.publicUrl ?? '')
const durationId = useId()
const duration = ref(String(SIGNED_URL_DURATIONS[0]))
const DURATION_KEYS: Record<(typeof SIGNED_URL_DURATIONS)[number], string> = { 3600: 'hour', 86400: 'day', 604800: 'week' }
const durationOptions = computed(() => SIGNED_URL_DURATIONS.map(seconds => ({ value: String(seconds), label: t(`media.links.durations.${DURATION_KEYS[seconds]}`) })))
/** Lien temporaire et adresses signées jusqu'à la même échéance (affiche, pistes, sources du lecteur). */
const link = ref<{
  url: string
  expiresAt: string
  posterUrl: string | null
  tracks: { id: string, url: string }[]
  sources: { url: string, type: string }[]
  /** Liste principale du streaming signée jusqu'à la même échéance (phase D4), null sans streaming. */
  stream: string | null
} | null>(null)
const linkError = ref<string>()
const generating = ref(false)
/** Lien temporaire retiré par un rechargement automatique (traitement) : un message le remplace. */
const linkOutdated = ref(false)
watch(mediaId, () => {
  linkOutdated.value = false
})

async function generateLink() {
  linkError.value = undefined
  linkOutdated.value = false
  generating.value = true
  try {
    const result = await $api(`/api/admin/media/${mediaId.value}/signed-url`, { method: 'POST', body: { expiresIn: Number(duration.value) } })
    link.value = { url: result.url, expiresAt: String(result.expiresAt), posterUrl: result.posterUrl, tracks: result.tracks, sources: result.sources, stream: result.streaming?.hls.url ?? null }
  }
  catch {
    linkError.value = t('common.unexpectedError')
  }
  finally {
    generating.value = false
  }
}

/**
 * Sources de l'extrait <video> ou <audio> : permanentes (public) ou signées avec le lien temporaire (privé) ;
 * null tant que le lien n'est pas créé. [] : aucune source lisible (format converti sans rendu).
 */
const snippetSources = computed(() => {
  const value = media.value
  if (!value || !(video.value || audio.value)) return null
  return value.visibility === 'PUBLIC' ? (publicUrl.value ? data.value?.publicSources ?? [] : null) : link.value?.sources ?? null
})

/** Extrait <video> ou <audio> : adresse publique, ou lien temporaire une fois créé (média privé). */
const snippet = computed(() => {
  const value = media.value
  const sources = snippetSources.value
  // Sans source lisible, l'extrait proposerait l'original (MKV…) qu'aucun navigateur ne lit.
  if (!value || !sources?.length) return null
  const isPublic = value.visibility === 'PUBLIC'
  const url = isPublic ? publicUrl.value : link.value?.url
  if (!url) return null
  // Adresses absolues des pistes : permanentes (public) ou signées avec le lien temporaire (privé).
  const trackUrls = new Map((isPublic ? data.value?.publicTrackUrls : link.value?.tracks)?.map(track => [track.id, track.url]) ?? [])
  const tracks = value.textTracks.filter(track => trackUrls.has(track.id)).map(track => ({
    src: trackUrls.get(track.id)!,
    kind: htmlTrackKind(track.kind),
    srclang: track.language,
    label: track.label,
    default: track.isDefault,
  }))
  const label = value.altText || value.title || ''
  if (audio.value) return audioSnippet({ url, mimeType: value.mimeType, codecs: audio.value.codecs, sources, label, tracks })
  if (!video.value) return null
  return videoSnippet({
    url,
    mimeType: value.mimeType,
    codecs: video.value.codecs,
    sources,
    stream: isPublic ? data.value?.publicStreaming?.hls.url ?? null : link.value?.stream ?? null,
    width: value.width,
    height: value.height,
    label,
    poster: isPublic ? data.value?.publicPosterUrl : link.value?.posterUrl,
    tracks,
  })
})

/** Aucune source lisible (format converti sans rendu) : pas d'extrait, une explication à la place. */
const snippetUnavailable = computed(() => snippetSources.value?.length === 0)

/** Nouveau point d'intérêt = nouvelle version : adresses rechargées, lien temporaire périmé. */
async function onFocalSaved() {
  await refresh()
  link.value = null
}

// ─── Image d'affiche (vidéos, phase D2) ou pochette (sons, A1-3) ─────────────

/** Textes de la section : « Image d'affiche » d'une vidéo, « Pochette » d'un son. */
function posterText(key: 'title' | 'description' | 'none' | 'hint' | 'remove' | 'removeTitle' | 'removeDescription' | 'removeConfirm' | 'saved' | 'removed'): string {
  return isAudio.value ? t(`media.audio.cover.${key}`) : t(`media.poster.${key}`)
}

const posterInput = useTemplateRef<HTMLInputElement>('posterInput')
const posterStatusEl = useTemplateRef<HTMLElement>('posterStatusEl')
const posterStatus = ref<StatusMessage | null>(null)
const posterBusy = ref<'capture' | 'upload' | 'remove' | null>(null)
const removePosterOpen = ref(false)
const posterAccept = computed(() => Object.keys(rules.value?.acceptedTypes.IMAGE ?? {}).join(','))

class PosterError extends Error {}

/** Message d'un refus du serveur (type, taille, fichier illisible) ou d'une capture impossible. */
function posterErrorMessage(error: unknown): string {
  if (error instanceof PosterError) return error.message
  const status = (error as { statusCode?: number } | null)?.statusCode
  if (status === 415) return t('media.poster.errors.unsupported')
  if (status === 413) return t('media.poster.errors.tooLarge', { max: formatBytes(rules.value?.maxUploadSizes.IMAGE ?? 0, locale.value) })
  if (status === 422) return t('media.poster.errors.unreadable')
  return errorFallback(error)
}

async function posterAction(kind: 'capture' | 'upload' | 'remove', task: () => Promise<string>) {
  posterStatus.value = null
  posterBusy.value = kind
  try {
    const message = await task()
    await refresh()
    link.value = null
    posterStatus.value = { variant: 'success', message }
  }
  catch (error) {
    posterStatus.value = { variant: 'error', message: posterErrorMessage(error) }
  }
  finally {
    posterBusy.value = null
    // Le bouton utilisé a pu disparaître (« Retirer ») : le focus va au message de résultat.
    await nextTick()
    posterStatusEl.value?.focus()
  }
}

async function sendPoster(blob: Blob, filename: string, time: number | null) {
  const form = new FormData()
  if (time !== null) form.append('time', String(Math.round(time * 1000) / 1000))
  form.append('file', blob, filename)
  await $api(`/api/admin/media/${mediaId.value}/poster`, { method: 'PUT', body: form })
}

/** Image affichée par le lecteur (mis en pause à l'endroit voulu). */
function useDisplayedFrame() {
  return posterAction('capture', async () => {
    const frame = player.value instanceof HTMLVideoElement ? await captureCurrentFrame(player.value) : null
    if (!frame) throw new PosterError(t('media.poster.captureFailed'))
    await sendPoster(frame.blob, 'poster.jpg', frame.time)
    return posterText('saved')
  })
}

function onPosterFile(event: Event) {
  const input = event.target as HTMLInputElement
  const chosen = input.files?.[0]
  input.value = ''
  if (!chosen) return
  posterAction('upload', async () => {
    await sendPoster(chosen, chosen.name, null)
    return posterText('saved')
  })
}

function removePoster() {
  removePosterOpen.value = false
  posterAction('remove', async () => {
    await $api(`/api/admin/media/${mediaId.value}/poster`, { method: 'DELETE' })
    return posterText('removed')
  })
}

/** Pistes modifiées : média rechargé (lecteur, extrait), lien temporaire à refaire. */
async function onTracksChanged() {
  await refresh()
  link.value = null
}

// ─── Préparation d'une vidéo envoyée avant D2, ou d'un son envoyé sans préparation ───

const prepareStatus = ref<StatusMessage | null>(null)
const preparing = ref(false)
const prepareStatusEl = useTemplateRef<HTMLElement>('prepareStatusEl')

/** Résultat de « Préparer » : fichier inchangé (rien à retirer, ou préparation impossible pour un son) ou nouvelle version. */
function prepareMessage(version: number, before: number | undefined): string {
  if (isAudio.value) {
    if (version !== before) return t('media.audio.prepare.done', { version })
    return audio.value?.metadataKept ? t('media.audio.prepare.kept') : t('media.audio.prepare.unchanged')
  }
  return version === before ? t('media.video.prepare.unchanged') : t('media.video.prepare.done', { version })
}

async function prepareMedia() {
  prepareStatus.value = null
  preparing.value = true
  const before = media.value?.version
  try {
    const result = await $api(`/api/admin/media/${mediaId.value}/prepare`, { method: 'POST' })
    await refresh()
    link.value = null
    prepareStatus.value = { variant: 'success', message: prepareMessage(result.media.version, before) }
  }
  catch (error) {
    prepareStatus.value = { variant: 'error', message: errorFallback(error) }
  }
  finally {
    preparing.value = false
    // Le bouton utilisé a pu disparaître (média préparé) : le focus va au message de résultat.
    await nextTick()
    prepareStatusEl.value?.focus()
  }
}

// ─── Traitement (vidéos, phase D3 ; sons, audio A2) ───────────────────────────────────────────

/**
 * Nouvel état du traitement (suivi toutes les 5 s, ou réponse de « Relancer ») : reporté dans la fiche
 * sans la recharger, sauf quand il faut la recharger entière (processingNeedsReload : nouvelle version,
 * tâche terminée ou en échec, mise à la corbeille ailleurs, rendu H.264 enregistré en cours de tâche).
 * Le formulaire n'est pas touché (observateur sur ses seules valeurs).
 */
async function applyProcessing(id: string, snapshot: ProcessingSnapshot) {
  const current = data.value
  if (!current || current.media.id !== id) return
  const before = current.media
  if (processingNeedsReload(before, snapshot)) {
    await reloadForProcessing(id)
    return
  }
  if (snapshot.processingState === before.processingState && snapshot.processing?.updatedAt === before.processing?.updatedAt) return
  data.value = { ...current, media: { ...before, processingState: snapshot.processingState, processing: snapshot.processing } }
}

/** Noms des rendus : un nouveau rendu change les sources du lecteur et de l'extrait. */
function renditionNames(value: { renditions: readonly { name: string }[] }): string {
  return value.renditions.map(rendition => rendition.name).join(' ')
}

/**
 * Rechargement que l'utilisateur n'a pas demandé (suivi du traitement) :
 *   - lu à part puis reporté d'un bloc : en échec (serveur redémarré, proxy), la fiche reste telle quelle
 *     — ni page d'erreur, ni saisie perdue — et la lecture suivante du suivi réessaie ;
 *   - le focus ne tombe jamais sur <body> : si l'élément qui l'avait disparaît (« Télécharger l'original »
 *     remplacé par le lecteur, lien temporaire retiré), il va au cadre du lecteur ou au titre de sa
 *     section (WCAG 2.4.3) ; le lecteur lui-même attend la fin de son utilisation (`playerSources`) ;
 *   - le lien temporaire n'est retiré que si la version ou les rendus changent (adresse, sources de
 *     l'extrait), avec un message à sa place.
 */
async function reloadForProcessing(id: string) {
  let fresh: typeof data.value
  try {
    fresh = await $api(`/api/admin/media/${id}`)
  }
  catch {
    return
  }
  const current = data.value
  if (!fresh || !current || current.media.id !== id) return
  const focus = focusFallback()
  const changed = fresh.media.version !== current.media.version || renditionNames(fresh.media) !== renditionNames(current.media)
  data.value = fresh
  if (changed && link.value) {
    link.value = null
    linkOutdated.value = true
  }
  await restoreFocus(focus)
}

/**
 * Élément qui a le focus, et la cible qui le recevra s'il disparaît : cadre du lecteur, ou titre de sa
 * section (focusable par programme : `tabindex="-1"`).
 */
function focusFallback(): { element: HTMLElement, target: HTMLElement | null } | null {
  const element = document.activeElement
  if (!(element instanceof HTMLElement) || element === document.body) return null
  const container = element.closest<HTMLElement>('figure, section')
  const target = container?.matches('figure') ? container : container?.querySelector<HTMLElement>('h2[tabindex="-1"]')
  return { element, target: target ?? null }
}

async function restoreFocus(focus: ReturnType<typeof focusFallback>) {
  if (!focus) return
  await nextTick()
  if (!focus.element.isConnected && focus.target?.isConnected && document.activeElement === document.body) focus.target.focus()
}

// Suivi dans le navigateur, seulement pendant la tâche (pas dans la corbeille : tâche annulée).
useProcessingPoll({
  target: () => (processingLive.value ? media.value?.id ?? null : null),
  fetch: (id, signal) => $api(`/api/admin/media/${id}/processing`, { signal }),
  onResult: applyProcessing,
})

/** « Traiter » / « Relancer » accepté : tâche en file, état reporté sans recharger la fiche. */
async function onProcessingRequested(snapshot: ProcessingSnapshot) {
  if (media.value) await applyProcessing(media.value.id, snapshot)
}

const trashBanner = useTemplateRef<HTMLElement>('trashBanner')

/** Fiche périmée (fichier remplacé, corbeille) signalée par « Relancer ». */
async function onProcessingStale() {
  await refresh()
  link.value = null
  // Média jamais traité mis à la corbeille ailleurs : la section « Traitement » disparaît avec son
  // message, qui avait le focus ; il va à la bannière de la corbeille, qui l'explique.
  await nextTick()
  if (!showProcessing.value && inTrash.value && document.activeElement === document.body) trashBanner.value?.focus()
}

// ─── Remplacement, corbeille ─────────────────────────────────────────────────

const replaceStatus = ref<StatusMessage | null>(null)

async function onReplaced() {
  await refresh()
  link.value = null
  replaceStatus.value = { variant: 'success', message: t('media.replace.success') }
}

const actionError = ref<string>()
const busy = ref(false)

async function moveToTrash() {
  actionError.value = undefined
  busy.value = true
  try {
    await $api(`/api/admin/media/${mediaId.value}`, { method: 'DELETE' })
    flash.set({ variant: 'success', message: t('media.trash.moved', { name: displayName.value }) })
    await navigateTo(backLink.value)
  }
  catch (error) {
    actionError.value = errorFallback(error)
  }
  finally {
    busy.value = false
  }
}

async function restore() {
  actionError.value = undefined
  busy.value = true
  try {
    await $api(`/api/admin/media/${mediaId.value}/restore`, { method: 'POST' })
    await refresh()
  }
  catch (error) {
    actionError.value = errorFallback(error)
  }
  finally {
    busy.value = false
  }
}

const purgeOpen = ref(false)
const purgeError = ref<string>()

// Avertissement avant la corbeille et la purge (architecture-analytics § 9.1) : servi N fois ces 30 derniers jours.
const { spaces: analytics } = useAnalyticsSpaces()
const { data: recent, execute: loadRecent } = useApiFetch('/api/admin/stats/recent', {
  query: computed(() => ({ ids: mediaId.value })),
  lazy: true,
  server: false,
  immediate: false,
})
const recentRequests = computed(() => (analytics.value?.enabled ? recent.value?.total ?? 0 : 0))
const recentNotice = computed(() => (recentRequests.value > 0 ? t('media.trash.recentlyServed', { count: new Intl.NumberFormat(locale.value).format(recentRequests.value) }, recentRequests.value) : ''))
// Côté navigateur seulement, pour qui peut mettre le média à la corbeille.
if (import.meta.client) {
  watch([canDelete, () => analytics.value?.enabled], ([deletable, enabled]) => {
    if (deletable && enabled) void loadRecent()
  }, { immediate: true })
}

async function purge() {
  purgeError.value = undefined
  busy.value = true
  try {
    await $api(`/api/admin/media/${mediaId.value}?permanent=true`, { method: 'DELETE' })
    flash.set({ variant: 'success', message: t('media.trash.purged', { name: displayName.value }) })
    purgeOpen.value = false
    await navigateTo(spaceList({ status: 'trash' }))
  }
  catch (error) {
    purgeError.value = errorFallback(error)
  }
  finally {
    busy.value = false
  }
}

// ─── Duplication, déplacement ────────────────────────────────────────────────

const { data: targets } = await useApiFetch('/api/admin/spaces', { query: { scope: 'media:upload' } })
const targetId = useId()
const organizeStatus = ref<StatusMessage | null>(null)
const organizing = ref<'duplicate' | 'move' | null>(null)

/** Valeur du sélecteur : identifiant du projet, ou « library ». */
const LIBRARY_VALUE = 'library'
const currentTarget = computed(() => project.value?.id ?? LIBRARY_VALUE)
const target = ref('')
watch(currentTarget, (value) => {
  target.value = value
}, { immediate: true })

const targetOptions = computed(() => (targets.value?.spaces ?? []).map((item) => {
  const value = item.type === 'project' ? item.id : LIBRARY_VALUE
  const label = item.type === 'project' ? t('space.project', { name: item.name }) : t('space.library')
  return { value, label: value === currentTarget.value ? t('media.organize.current', { space: label }) : label }
}))

// Dossier cible dans l'espace choisi (racine par défaut ; dossier actuel pour l'espace du média).
const ROOT_FOLDER = 'root'
const targetFolderId = useId()
const targetFolder = ref(ROOT_FOLDER)
const sameSpace = computed(() => target.value === currentTarget.value)
const currentFolderValue = computed(() => media.value?.folderId ?? ROOT_FOLDER)
const { data: targetFolders } = await useApiFetch('/api/admin/folders', {
  query: computed(() => ({ project: target.value && target.value !== LIBRARY_VALUE ? target.value : undefined })),
})
const targetFolderIndex = computed(() => indexFolders(targetFolders.value?.folders ?? []))
const targetFolderOptions = computed(() => [
  { value: ROOT_FOLDER, label: t('folders.root') },
  ...flattenFolders(targetFolderIndex.value).map(({ folder }) => ({ value: folder.id, label: folderPathLabel(targetFolderIndex.value, folder.id) })),
].map(option => (sameSpace.value && option.value === currentFolderValue.value
  ? { ...option, label: t('media.organize.current', { space: option.label }) }
  : option)))
watch([target, currentFolderValue], () => {
  targetFolder.value = sameSpace.value ? currentFolderValue.value : ROOT_FOLDER
}, { immediate: true })

/** Déplacer : vers un autre espace (media:delete) ou un autre dossier du même espace (media:write). */
const canMove = computed(() => (sameSpace.value ? canWrite.value && targetFolder.value !== currentFolderValue.value : canDelete.value))

function spaceRequest(action: 'duplicate' | 'move', body: { projectId: string | null, folderId: string | null }) {
  return $api(`/api/admin/media/${mediaId.value}/${action}`, { method: 'POST', body })
}

function folderRequest(folderId: string | null) {
  return $api(`/api/admin/media/${mediaId.value}`, { method: 'PATCH', body: { folderId } })
}

async function organize(action: 'duplicate' | 'move') {
  if (!target.value) return
  organizeStatus.value = null
  organizing.value = action
  const folderId = targetFolder.value === ROOT_FOLDER ? null : targetFolder.value
  const targetProject = targets.value?.spaces.find(item => item.type === 'project' && item.id === target.value)
  const spaceName = targetProject?.type === 'project' ? t('space.project', { name: targetProject.name }) : t('space.library')
  const destination = folderId ? `${spaceName} / ${folderPathLabel(targetFolderIndex.value, folderId)}` : spaceName
  try {
    if (action === 'duplicate') {
      const result = await spaceRequest('duplicate', { projectId: target.value === LIBRARY_VALUE ? null : target.value, folderId })
      flash.set({ variant: 'success', message: t('media.organize.duplicated', { space: destination }) })
      await navigateTo({ path: `/admin/media/${result.media.id}`, query: from.value ? { from: from.value } : undefined })
      return
    }
    if (sameSpace.value) await folderRequest(folderId)
    else await spaceRequest('move', { projectId: target.value === LIBRARY_VALUE ? null : target.value, folderId })
    await refresh()
    organizeStatus.value = { variant: 'success', message: t('media.organize.moved', { space: destination }) }
  }
  catch (error) {
    const { code } = apiError(error)
    organizeStatus.value = {
      variant: 'error',
      message: code && (FOLDER_ERROR_CODES as readonly string[]).includes(code) ? t(`folders.errors.${code}`) : errorFallback(error),
    }
  }
  finally {
    organizing.value = null
  }
}

// Message laissé par une duplication (redirection vers la copie).
const pageFlash = flash.consume()
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <NuxtLink :to="backLink" class="mb-4 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground">
      <ArrowLeft class="size-4" aria-hidden="true" />
      {{ backLabel }}
    </NuxtLink>

    <UiAlert v-if="error" variant="error" live="assertive" :title="t('media.detail.loadError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>

    <template v-else-if="media">
      <AdminPageHeader :title="displayName" :description="media.title ? media.originalName : undefined">
        <template #actions>
          <UiBadge :variant="media.visibility === 'PRIVATE' ? 'neutral' : 'primary'">
            {{ t(`media.visibility.${media.visibility}.label`) }}
          </UiBadge>
        </template>
      </AdminPageHeader>

      <UiAlert v-if="pageFlash" :variant="pageFlash.variant" live="polite" class="mb-6">
        {{ pageFlash.message }}
      </UiAlert>

      <UiAlert v-if="!canWrite" variant="info" class="mb-6">
        {{ project?.archivedAt ? t('media.detail.archivedProject') : t('media.detail.readOnly') }}
      </UiAlert>

      <!-- Focusable par programme : cible du focus quand la section qui l'avait disparaît (mise à la corbeille ailleurs). -->
      <div v-if="inTrash" ref="trashBanner" tabindex="-1" class="mb-6 rounded-lg">
        <UiAlert variant="warning" :title="t('media.trash.bannerTitle')">
          <p>{{ t('media.trash.bannerDescription') }}</p>
          <div v-if="canDelete" class="mt-3 flex flex-wrap gap-3">
            <UiButton variant="outline" size="sm" :loading="busy" @click="restore">
              <ArchiveRestore aria-hidden="true" />
              {{ t('media.trash.restore') }}
            </UiButton>
            <UiButton variant="destructive" size="sm" @click="purgeOpen = true">
              <Trash2 aria-hidden="true" />
              {{ t('media.trash.purge') }}
            </UiButton>
          </div>
        </UiAlert>
      </div>
      <UiAlert v-if="actionError" variant="error" live="assertive" class="mb-6">
        {{ actionError }}
      </UiAlert>

      <div class="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <!-- Aperçu et informations -->
        <div class="grid content-start gap-6">
          <!-- Focusable par programme : cible du focus quand le lien « Télécharger l'original » laisse place au lecteur. -->
          <figure :tabindex="isTimed ? -1 : undefined" :class="cn('overflow-hidden rounded-xl border border-border', isTimed ? 'bg-muted' : 'bg-checker')">
            <!-- Lecteur natif : commandes au clavier, jamais de lecture automatique (WCAG 1.4.2), métadonnées seules chargées. -->
            <video
              v-if="isVideo && playable"
              :key="sourcesKey"
              ref="player"
              :poster="media.poster?.url ?? undefined"
              controls
              preload="metadata"
              playsinline
              :width="media.width ?? undefined"
              :height="media.height ?? undefined"
              :aria-label="displayName"
              :aria-describedby="media.altText ? playerDescriptionId : undefined"
              class="mx-auto block h-auto max-h-[28rem] w-auto max-w-full"
              @loadedmetadata="onPlayerMetadata"
              @pause="syncPlayerSources"
              @ended="syncPlayerSources"
              @focusout="syncPlayerSources"
            >
              <source v-for="source in playerSources" :key="source.url" :src="source.url" :type="source.type">
              <track
                v-for="track in media.textTracks"
                :key="track.id"
                :kind="htmlTrackKind(track.kind)"
                :srclang="track.language"
                :label="track.label"
                :src="track.url"
                :default="track.isDefault"
              >
              <p class="p-4 text-sm text-foreground">
                {{ t('media.video.fallback') }}
                <a :href="media.url" class="text-primary underline underline-offset-4">{{ t('media.video.download') }}</a>
              </p>
            </video>
            <!-- Aucune source lisible (format converti sans rendu) : même emplacement, original en téléchargement. -->
            <div v-else-if="isVideo" class="flex aspect-video max-h-[28rem] w-full flex-col items-center justify-center gap-3 p-6 text-center">
              <Film class="size-8 text-muted-foreground" aria-hidden="true" />
              <p class="max-w-sm text-sm text-foreground">
                {{ processingLive ? t('media.video.placeholder.pending') : t('media.video.placeholder.unplayable') }}
              </p>
              <a :href="media.url" class="inline-flex min-h-6 items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline underline-offset-4">
                <Download class="size-4" aria-hidden="true" />
                {{ t('media.video.downloadOriginal') }}
              </a>
            </div>
            <!-- Son : pochette à côté du lecteur natif ; jamais de lecture automatique ni en boucle (WCAG 1.4.2). -->
            <div v-else-if="isAudio" class="flex flex-col items-center gap-4 p-5 sm:flex-row">
              <img
                v-if="media.poster && media.previewUrl"
                ref="coverEl"
                :src="media.previewUrl"
                alt=""
                class="size-28 shrink-0 rounded-lg border border-border bg-surface object-contain"
                :style="coverPlaceholder.style.value"
                @load="coverPlaceholder.onLoad"
              >
              <div v-else class="flex size-28 shrink-0 items-center justify-center rounded-lg border border-border bg-surface">
                <AudioLines class="size-10 text-muted-foreground" aria-hidden="true" />
              </div>
              <!-- Pistes sans `default` : leur mode est réglé par l'aperçu de la transcription (`data-track-id`). -->
              <audio
                v-if="playable"
                :key="sourcesKey"
                ref="player"
                controls
                preload="metadata"
                :aria-label="displayName"
                :aria-describedby="media.altText ? playerDescriptionId : undefined"
                class="w-full min-w-0"
                @loadedmetadata="onPlayerMetadata"
                @pause="syncPlayerSources"
                @ended="syncPlayerSources"
                @focusout="syncPlayerSources"
              >
                <source v-for="source in playerSources" :key="source.url" :src="source.url" :type="source.type">
                <track
                  v-for="track in media.textTracks"
                  :key="track.id"
                  :data-track-id="track.id"
                  :kind="htmlTrackKind(track.kind)"
                  :srclang="track.language"
                  :label="track.label"
                  :src="track.url"
                >
                <p class="text-sm text-foreground">
                  {{ t('media.audio.fallback') }}
                  <a :href="media.url" class="text-primary underline underline-offset-4">{{ t('media.video.download') }}</a>
                </p>
              </audio>
              <div v-else class="grid justify-items-center gap-2 text-center sm:justify-items-start sm:text-left">
                <p class="text-sm text-foreground">
                  {{ audioUnplayable }}
                </p>
                <a :href="media.url" class="inline-flex min-h-6 items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline underline-offset-4">
                  <Download class="size-4" aria-hidden="true" />
                  {{ t('media.video.downloadOriginal') }}
                </a>
              </div>
            </div>
            <img
              v-else
              ref="originalEl"
              :src="media.url"
              :alt="media.altText ?? ''"
              :width="media.width ?? undefined"
              :height="media.height ?? undefined"
              class="mx-auto max-h-[28rem] w-auto object-contain"
              :style="originalPlaceholder.style.value"
              @load="originalPlaceholder.onLoad"
            >
            <p v-if="isTimed && media.altText" :id="playerDescriptionId" class="sr-only">
              {{ media.altText }}
            </p>
          </figure>

          <!-- Transcription d'un son (§ 9) : répliques lues dans la piste, la lecture placée au début de chacune. -->
          <AdminAudioTranscript v-if="isAudio && playable" :player="player" :tracks="media.textTracks" />

          <div v-if="notices.length > 0 || prepareStatus" class="grid gap-3">
            <UiAlert v-for="notice in notices" :key="notice.key" :variant="notice.variant" :title="notice.title">
              {{ notice.text }}
            </UiAlert>
            <div v-if="prepareStatus" ref="prepareStatusEl" tabindex="-1" class="rounded-lg">
              <UiAlert :variant="prepareStatus.variant" :live="prepareStatus.variant === 'error' ? 'assertive' : 'polite'">
                {{ prepareStatus.message }}
              </UiAlert>
            </div>
          </div>

          <!-- Traitement par ffmpeg (phase D3) : état, avancement suivi pendant la tâche, rendus, « Relancer ». -->
          <AdminVideoProcessingPanel
            v-if="showProcessing"
            :media-id="media.id"
            :kind="isAudio ? 'AUDIO' : 'VIDEO'"
            :state="media.processingState"
            :processing="media.processing"
            :renditions="media.renditions"
            :streaming="media.streaming"
            :can-write="canWrite"
            :in-trash="inTrash"
            :active="processingEnabled"
            :has-poster="Boolean(media.poster)"
            @updated="onProcessingRequested"
            @stale="onProcessingStale"
          />

          <!-- Image d'affiche (vignette, attribut poster, source des dérivés de la vidéo) ou pochette d'un son. -->
          <section v-if="isTimed && !inTrash" aria-labelledby="poster-title" class="grid gap-4 rounded-xl border border-border bg-surface p-5 shadow-xs">
            <div>
              <h2 id="poster-title" class="text-base font-semibold text-foreground">
                {{ posterText('title') }}
              </h2>
              <p class="mt-1 text-sm text-muted-foreground">
                {{ posterText('description') }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <img
                v-if="media.poster && media.previewUrl"
                :src="media.previewUrl"
                alt=""
                class="h-24 w-auto max-w-40 rounded-md border border-border bg-muted object-contain"
              >
              <div v-else class="flex h-24 w-40 items-center justify-center rounded-md border border-dashed border-input bg-muted px-2 text-center text-xs text-muted-foreground">
                {{ posterText('none') }}
              </div>
              <!-- Son : la pochette vient du fichier ou d'un envoi, sans moment de capture ; seules ses dimensions. -->
              <p v-if="media.poster" class="text-sm text-foreground">
                <template v-if="isVideo">
                  {{ media.poster.time === null ? t('media.poster.uploaded') : t('media.poster.captured', { time: formatClock(Math.floor(media.poster.time)) }) }}
                </template>
                <span :class="cn('block', isVideo && 'text-muted-foreground')">{{ t('media.dimensions', { width: media.poster.width, height: media.poster.height }) }}</span>
              </p>
            </div>
            <div v-if="posterStatus" ref="posterStatusEl" tabindex="-1" class="rounded-lg">
              <UiAlert :variant="posterStatus.variant" :live="posterStatus.variant === 'error' ? 'assertive' : 'polite'">
                {{ posterStatus.message }}
              </UiAlert>
            </div>
            <template v-if="canWrite">
              <div class="flex flex-wrap gap-2">
                <!-- Capture : seulement avec un lecteur vidéo (format converti sans rendu : rien à afficher). -->
                <UiButton v-if="isVideo && playable" variant="secondary" :loading="posterBusy === 'capture'" :disabled="posterBusy !== null" @click="useDisplayedFrame">
                  <Camera aria-hidden="true" />
                  {{ t('media.poster.capture') }}
                </UiButton>
                <UiButton variant="outline" :loading="posterBusy === 'upload'" :disabled="posterBusy !== null" @click="posterInput?.click()">
                  <ImageUp aria-hidden="true" />
                  {{ t('media.poster.upload') }}
                </UiButton>
                <UiButton v-if="media.poster" variant="outline" :loading="posterBusy === 'remove'" :disabled="posterBusy !== null" @click="removePosterOpen = true">
                  <Trash2 aria-hidden="true" />
                  {{ posterText('remove') }}
                </UiButton>
              </div>
              <input ref="posterInput" type="file" class="hidden" :accept="posterAccept" @change="onPosterFile">
              <!-- Vidéo pas encore lisible : la capture viendra avec sa version compatible, si la tâche la prépare. -->
              <p class="text-xs text-muted-foreground">
                <template v-if="isAudio || playable">
                  {{ posterText('hint') }}
                </template>
                <template v-else>
                  {{ t('media.video.posterHintUnplayable') }}
                  <template v-if="processingLive">
                    {{ t('media.video.posterHintLater') }}
                  </template>
                </template>
              </p>
            </template>
          </section>

          <!-- Sous-titres et pistes de texte (vidéo, WCAG 1.2.2) ; transcription et pistes de texte (son, WCAG 1.2.1). -->
          <AdminTextTracksPanel v-if="isTimed && !inTrash" :media-id="media.id" :media-kind="media.kind" :tracks="media.textTracks" :can-write="canWrite" @changed="onTracksChanged" />

          <!-- Vidéo envoyée avant la préparation automatique, son envoyé sans préparation : même traitement à la demande. -->
          <section v-if="canPrepare" aria-labelledby="prepare-title" class="grid gap-3 rounded-xl border border-border bg-surface p-5 shadow-xs">
            <h2 id="prepare-title" class="text-base font-semibold text-foreground">
              {{ isAudio ? t('media.audio.prepare.title') : t('media.video.prepare.title') }}
            </h2>
            <p class="text-sm text-muted-foreground">
              {{ isAudio ? t('media.audio.prepare.description') : t('media.video.prepare.description') }}
            </p>
            <div>
              <UiButton variant="secondary" :loading="preparing" @click="prepareMedia">
                {{ isAudio ? t('media.audio.prepare.button') : t('media.video.prepare.button') }}
              </UiButton>
            </div>
          </section>

          <section aria-labelledby="info-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="info-title" class="text-lg font-semibold text-foreground">
              {{ t('media.detail.infoTitle') }}
            </h2>
            <dl class="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.space') }}
                </dt>
                <dd class="font-medium text-foreground">
                  <NuxtLink v-if="project" :to="`/admin/projects/${project.id}`" class="text-primary underline-offset-4 hover:underline">
                    {{ spaceLabel }}
                  </NuxtLink>
                  <template v-else>
                    {{ spaceLabel }}
                  </template>
                </dd>
              </div>
              <div class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.folder') }}
                </dt>
                <dd class="font-medium break-words text-foreground">
                  <NuxtLink v-if="media.folderId && folderPath" :to="spaceList({ folder: media.folderId })" class="text-primary underline-offset-4 hover:underline">
                    {{ folderPath }}
                  </NuxtLink>
                  <template v-else>
                    {{ t('media.detail.noFolder') }}
                  </template>
                </dd>
              </div>
              <div v-if="media.duplicatedFromId" class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.duplicatedFrom') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ t('media.detail.duplicatedFromValue') }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.format') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ media.extension?.toUpperCase() }} <span class="text-muted-foreground">({{ media.mimeType }})</span>
                </dd>
              </div>
              <div v-if="media.width && media.height" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.dimensions') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ t('media.dimensions', { width: media.width, height: media.height }) }}
                </dd>
              </div>
              <div v-if="isTimed" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.duration') }}
                </dt>
                <dd class="font-medium text-foreground">
                  <template v-if="media.duration !== null">
                    <span aria-hidden="true">{{ durationEstimated ? t('media.detail.estimatedDuration', { duration: formatClock(media.duration) }) : formatClock(media.duration) }}</span>
                    <span class="sr-only">{{ durationEstimated ? t('media.detail.estimatedDuration', { duration: formatDuration(media.duration, locale) }) : formatDuration(media.duration, locale) }}</span>
                  </template>
                  <template v-else>
                    {{ t('media.detail.unknownDuration') }}
                  </template>
                </dd>
              </div>
              <div v-if="codecLines.length > 0" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.codecs') }}
                </dt>
                <dd class="font-medium text-foreground">
                  <span v-for="line in codecLines" :key="line" class="block">{{ line }}</span>
                </dd>
              </div>
              <!-- Son : codec, fréquence, canaux, profondeur (FLAC, WAV, ALAC). -->
              <template v-if="audio">
                <div class="grid gap-0.5">
                  <dt class="text-muted-foreground">
                    {{ t('media.detail.codec') }}
                  </dt>
                  <dd class="font-medium text-foreground">
                    {{ audio.audioCodec ? codecLabel(audio.audioCodec) : t('media.audio.codecUnknown') }}
                  </dd>
                </div>
                <div v-if="sampleRateLabel" class="grid gap-0.5">
                  <dt class="text-muted-foreground">
                    {{ t('media.detail.sampleRate') }}
                  </dt>
                  <dd class="font-medium text-foreground">
                    {{ sampleRateLabel }}
                  </dd>
                </div>
                <div v-if="channelsLabel" class="grid gap-0.5">
                  <dt class="text-muted-foreground">
                    {{ t('media.detail.channels') }}
                  </dt>
                  <dd class="font-medium text-foreground">
                    {{ channelsLabel }}
                  </dd>
                </div>
                <div v-if="audio.bitsPerSample" class="grid gap-0.5">
                  <dt class="text-muted-foreground">
                    {{ t('media.detail.bitDepth') }}
                  </dt>
                  <dd class="font-medium text-foreground">
                    {{ t('media.detail.bitDepthValue', { bits: audio.bitsPerSample }) }}
                  </dd>
                </div>
              </template>
              <div v-if="preparable || audio" class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.preparation') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ preparationLabel }}
                </dd>
              </div>
              <div v-if="bitrate" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.bitrate') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ formatBitrate(bitrate, locale) }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.size') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ formatBytes(media.size, locale) }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.version') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ media.version }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.uploadedBy') }}
                </dt>
                <dd class="font-medium break-all text-foreground">
                  {{ uploaderName }}
                </dd>
              </div>
              <div v-if="media.uploadedByToken" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.credential') }}
                </dt>
                <dd class="font-medium break-all text-foreground">
                  {{ t(`credentials.named.${media.uploadedByToken.type}`, { name: media.uploadedByToken.name }) }}
                  <code class="block font-mono text-xs font-normal text-muted-foreground">{{ media.uploadedByToken.prefix }}…</code>
                </dd>
              </div>
              <div v-if="media.uploadSubject" class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.subject') }}
                </dt>
                <dd class="font-medium break-all text-foreground">
                  {{ media.uploadSubject }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.createdAt') }}
                </dt>
                <dd class="font-medium text-foreground">
                  <NuxtTime :datetime="media.createdAt" :locale="locale" date-style="medium" time-style="short" />
                </dd>
              </div>
              <div v-if="media.sourceRef" class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.sourceRef') }}
                </dt>
                <dd class="font-mono text-xs break-all text-foreground">
                  {{ media.sourceRef }}
                </dd>
              </div>
              <div class="grid gap-0.5 sm:col-span-2">
                <dt class="text-muted-foreground">
                  {{ t('media.detail.checksum') }}
                </dt>
                <dd class="font-mono text-xs break-all text-foreground">
                  {{ media.checksum }}
                </dd>
              </div>
            </dl>
          </section>

          <!-- Diffusion (statistiques, architecture-analytics § 9.1) -->
          <AdminStatsMediaDelivery :media-id="media.id" :kind="media.kind" :project-id="media.projectId" />
        </div>

        <div class="grid content-start gap-6">
          <!-- Métadonnées éditoriales -->
          <section aria-labelledby="edit-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="edit-title" class="text-lg font-semibold text-foreground">
              {{ t('media.detail.editTitle') }}
            </h2>
            <!-- Lecture seule : les valeurs restent lisibles (pas de champs désactivés). -->
            <dl v-if="!canWrite" class="mt-4 grid gap-3 text-sm">
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.fields.title') }}
                </dt>
                <dd class="font-medium break-words text-foreground">
                  {{ media.title || '—' }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ isTimed ? t('media.fields.videoDescription') : t('media.fields.altText') }}
                </dt>
                <dd class="font-medium break-words text-foreground">
                  {{ media.altText || '—' }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.fields.visibility') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ t(`media.visibility.${media.visibility}.label`) }}
                </dd>
              </div>
              <div class="grid gap-0.5">
                <dt class="text-muted-foreground">
                  {{ t('media.fields.tags') }}
                </dt>
                <dd>
                  <ul v-if="media.tags.length > 0" class="flex flex-wrap gap-1.5">
                    <li v-for="tag in media.tags" :key="tag.id">
                      <AdminTagBadge :tag="tag" />
                    </li>
                  </ul>
                  <span v-else class="font-medium text-foreground">—</span>
                </dd>
              </div>
            </dl>
            <form v-else class="mt-5 grid gap-5" novalidate @submit.prevent="save">
              <UiAlert v-if="saveStatus" :variant="saveStatus.variant" :live="saveStatus.variant === 'error' ? 'assertive' : 'polite'">
                {{ saveStatus.message }}
              </UiAlert>
              <UiFormField :id="FIELD_IDS.title" v-slot="field" :label="t('media.fields.title')" :hint="t('media.fields.titleHint')" :error="message('title')">
                <UiInput v-bind="field" v-model="form.title" name="title" autocomplete="off" :maxlength="MEDIA_TEXT_MAX_LENGTH" @input="clear('title')" />
              </UiFormField>
              <UiFormField
                :id="FIELD_IDS.altText"
                v-slot="field"
                :label="isTimed ? t('media.fields.videoDescription') : t('media.fields.altText')"
                :hint="isAudio ? t('media.fields.audioDescriptionHint') : isVideo ? t('media.fields.videoDescriptionHint') : t('media.fields.altTextHint')"
                :error="message('altText')"
              >
                <UiInput v-bind="field" v-model="form.altText" name="altText" autocomplete="off" :maxlength="MEDIA_TEXT_MAX_LENGTH" @input="clear('altText')" />
              </UiFormField>
              <UiRadioCards
                :id="FIELD_IDS.visibility"
                v-model="form.visibility"
                :legend="t('media.fields.visibility')"
                :options="visibilityOptions"
                :columns="2"
                :error="message('visibility')"
              />
              <div class="grid gap-1.5">
                <AdminTagInput
                  :id="FIELD_IDS.tagIds"
                  v-model="form.tagIds"
                  :options="tagOptions"
                  :label="t('media.fields.tags')"
                  :hint="t('media.fields.tagsHint')"
                  :error="message('tagIds')"
                />
                <NuxtLink v-if="tagsManageLink" :to="tagsManageLink" class="justify-self-start text-sm text-primary underline-offset-4 hover:underline">
                  {{ t('tags.manageLink') }}
                </NuxtLink>
              </div>
              <div class="flex justify-end">
                <UiButton type="submit" :loading="saving" :disabled="inTrash">
                  {{ t('common.save') }}
                </UiButton>
              </div>
            </form>
          </section>

          <!-- Point d'intérêt (images, affiche d'une vidéo, pochette d'un son) : sa modification crée une nouvelle version. -->
          <AdminFocalPointEditor
            v-if="!inTrash && media.previewUrl && derivedSize"
            :media-id="media.id"
            :src="media.previewUrl"
            :width="derivedSize.width"
            :height="derivedSize.height"
            :focal-point="media.focalPoint"
            :can-edit="canWrite"
            @saved="onFocalSaved"
          />

          <!-- Générateur d'adresses (images) : aperçu à la volée, adresse signée si nécessaire, extraits HTML. -->
          <AdminUrlGenerator
            v-if="!inTrash && data?.transforms && media.previewUrl && derivedSize"
            :media-id="media.id"
            :version="media.version"
            :src="media.previewUrl"
            :width="derivedSize.width"
            :height="derivedSize.height"
            :alt-text="media.altText"
            :visibility="media.visibility"
            :options="data.transforms"
            :project-id="project?.id ?? null"
          />

          <!-- Liens -->
          <section v-if="!inTrash" aria-labelledby="links-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <!-- Focusable par programme : cible du focus quand le lien temporaire est retiré par le suivi du traitement. -->
            <h2 id="links-title" tabindex="-1" class="rounded-sm text-lg font-semibold text-foreground">
              {{ t('media.links.title') }}
            </h2>
            <div v-if="media.visibility === 'PUBLIC'" class="mt-4 grid gap-2">
              <p class="text-sm text-muted-foreground">
                {{ t('media.links.publicDescription') }}
              </p>
              <UiCopyField :label="t('media.links.publicUrl')" :value="publicUrl" />
            </div>
            <div v-else class="mt-4 grid gap-4">
              <p class="text-sm text-muted-foreground">
                {{ t('media.links.privateDescription') }}
              </p>
              <div class="flex flex-wrap items-end gap-3">
                <div class="grid gap-1.5">
                  <label :for="durationId" class="text-sm font-medium text-foreground">{{ t('media.links.duration') }}</label>
                  <UiSelect :id="durationId" v-model="duration" :options="durationOptions" class="w-44" />
                </div>
                <UiButton variant="outline" :loading="generating" @click="generateLink">
                  <Link2 aria-hidden="true" />
                  {{ t('media.links.generate') }}
                </UiButton>
              </div>
              <UiAlert v-if="linkError" variant="error" live="assertive">
                {{ linkError }}
              </UiAlert>
              <UiAlert v-if="linkOutdated && !link" variant="info" live="polite">
                {{ t('media.links.outdated') }}
              </UiAlert>
              <div v-if="link" class="grid gap-1">
                <UiCopyField :label="t('media.links.temporaryUrl')" :value="link.url" />
                <p class="text-sm text-muted-foreground">
                  <i18n-t keypath="media.links.expires" tag="span" scope="global">
                    <template #date>
                      <NuxtTime :datetime="link.expiresAt" :locale="locale" date-style="long" time-style="short" class="font-medium text-foreground" />
                    </template>
                  </i18n-t>
                </p>
              </div>
            </div>
            <div v-if="snippet" class="mt-5 grid gap-2 border-t border-border pt-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-sm font-semibold text-foreground">
                  {{ isAudio ? t('media.audio.snippet.title') : t('media.video.snippet.title') }}
                </h3>
                <UiCopyButton :value="snippet" :label="isAudio ? t('media.audio.snippet.copy') : t('media.video.snippet.copy')" />
              </div>
              <p class="text-sm text-muted-foreground">
                {{ isAudio ? t('media.audio.snippet.description') : t('media.video.snippet.description') }}
                <template v-if="media.visibility === 'PRIVATE'">
                  {{ isAudio ? t('media.audio.snippet.privateNote') : t('media.video.snippet.privateNote') }}
                </template>
              </p>
              <pre class="rounded-lg border border-border bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap text-foreground"><code>{{ snippet }}</code></pre>
            </div>
            <div v-else-if="snippetUnavailable" class="mt-5 grid gap-2 border-t border-border pt-5">
              <h3 class="text-sm font-semibold text-foreground">
                {{ t('media.video.snippet.title') }}
              </h3>
              <p class="text-sm text-muted-foreground">
                {{ processingLive ? t('media.video.snippet.pending') : t('media.video.snippet.unavailable') }}
              </p>
            </div>
          </section>

          <!-- Remplacement -->
          <section v-if="!inTrash && rules && canWrite" aria-labelledby="replace-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="replace-title" class="text-lg font-semibold text-foreground">
              {{ t('media.replace.title') }}
            </h2>
            <p class="mt-2 mb-4 text-sm text-muted-foreground">
              {{ t('media.replace.description') }}
            </p>
            <UiAlert v-if="replaceStatus" :variant="replaceStatus.variant" live="polite" class="mb-4">
              {{ replaceStatus.message }}
            </UiAlert>
            <AdminMediaUploader
              :rules="rules"
              :endpoint="`/api/admin/media/${media.id}/file`"
              method="PUT"
              :multiple="false"
              :with-visibility="false"
              :kinds="[media.kind]"
              @uploaded="onReplaced"
            />
          </section>

          <!-- Duplication, déplacement -->
          <section v-if="!inTrash" aria-labelledby="organize-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="organize-title" class="text-lg font-semibold text-foreground">
              {{ t('media.organize.title') }}
            </h2>
            <p class="mt-2 text-sm text-muted-foreground">
              {{ t('media.organize.description') }}
            </p>
            <p v-if="targetOptions.length === 0" class="mt-4 text-sm text-foreground">
              {{ t('media.organize.noTargets') }}
            </p>
            <div v-else class="mt-4 grid gap-4">
              <div class="flex flex-wrap items-end gap-3">
                <div class="grid min-w-56 flex-1 gap-1.5">
                  <label :for="targetId" class="text-sm font-medium text-foreground">{{ t('media.organize.target') }}</label>
                  <UiSelect :id="targetId" v-model="target" :options="targetOptions" />
                </div>
                <div class="grid min-w-56 flex-1 gap-1.5">
                  <label :for="targetFolderId" class="text-sm font-medium text-foreground">{{ t('media.organize.folder') }}</label>
                  <UiSelect :id="targetFolderId" v-model="targetFolder" :options="targetFolderOptions" />
                </div>
                <UiButton variant="outline" :loading="organizing === 'duplicate'" @click="organize('duplicate')">
                  <Copy aria-hidden="true" />
                  {{ t('media.organize.duplicate') }}
                </UiButton>
                <UiButton
                  v-if="canDelete || canWrite"
                  variant="outline"
                  :disabled="!canMove"
                  :loading="organizing === 'move'"
                  @click="organize('move')"
                >
                  <FolderInput aria-hidden="true" />
                  {{ t('media.organize.move') }}
                </UiButton>
              </div>
              <p v-if="(canDelete || canWrite) && !canMove" class="text-sm text-muted-foreground">
                {{ t('media.organize.moveDisabled') }}
              </p>
              <UiAlert v-if="organizeStatus" :variant="organizeStatus.variant" :live="organizeStatus.variant === 'error' ? 'assertive' : 'polite'">
                {{ organizeStatus.message }}
              </UiAlert>
            </div>
          </section>

          <!-- Corbeille -->
          <section v-if="!inTrash && canDelete" aria-labelledby="trash-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="trash-title" class="text-lg font-semibold text-foreground">
              {{ t('media.trash.title') }}
            </h2>
            <p class="mt-2 text-sm text-muted-foreground">
              {{ t('media.trash.description') }}
            </p>
            <UiAlert v-if="recentNotice" variant="warning" class="mt-3">
              {{ recentNotice }}
            </UiAlert>
            <UiButton variant="outline" class="mt-4" :loading="busy" @click="moveToTrash">
              <Trash2 aria-hidden="true" />
              {{ t('media.trash.move') }}
            </UiButton>
          </section>
        </div>
      </div>

      <UiDialog
        v-model:open="removePosterOpen"
        :title="posterText('removeTitle')"
        :description="posterText('removeDescription')"
      >
        <template #actions>
          <UiButton variant="outline" autofocus @click="removePosterOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton variant="destructive" @click="removePoster">
            {{ posterText('removeConfirm') }}
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        v-model:open="purgeOpen"
        :title="t('media.trash.confirmTitle')"
        :description="t('media.trash.confirmDescription', { name: displayName })"
      >
        <UiAlert v-if="recentNotice" variant="warning">
          {{ recentNotice }}
        </UiAlert>
        <UiAlert v-if="purgeError" variant="error" live="assertive">
          {{ purgeError }}
        </UiAlert>
        <template #actions>
          <UiButton variant="outline" autofocus @click="purgeOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton variant="destructive" :loading="busy" @click="purge">
            {{ t('media.trash.confirm') }}
          </UiButton>
        </template>
      </UiDialog>
    </template>
  </div>
</template>
