import { type AudioContainer, type AudioMetadata, isConvertedAudioContainer } from '#shared/utils/audio'
import { AUDIO_MAX_DURATION, type JobStep, type RenditionMode, type RenditionName, type VideoJobErrorCode } from '#shared/utils/video-processing'
import type { AudioFileProbe } from './ffprobe'

/**
 * Décisions du traitement d'un son (.claude/architecture-audio-a2.md § 5) : faut-il un rendu AAC, et que fait la
 * tâche ? Fonctions pures, testées. À la différence d'une vidéo, la première question est réglée **à l'envoi**,
 * avec les métadonnées déjà lues : un son qui n'a besoin de rien n'a ni tâche ni état de traitement (DA20).
 */

/** Débit au-delà duquel un son sans perte (WAV, FLAC) mérite un rendu : le maximum d'un MP3. */
export const LOSSLESS_MAX_BITRATE = 320_000
/** Débit au plus d'un AAC repris sans réencodage. */
const COPY_MAX_BITRATE = 320_000
const COPY_MAX_SAMPLE_RATE = 48_000
/** Profils d'AAC lus par tous les navigateurs (noms de ffprobe). */
const COPY_PROFILES = new Set(['LC', 'HE-AAC', 'HE-AACv2'])
/** Conteneurs dont la durée annoncée n'est qu'une estimation : calculée par ffmpeg d'après la taille et le débit. */
const ESTIMATED_DURATION_CONTAINERS = new Set<AudioContainer>(['aac', 'amr'])

/**
 * Le rendu sert-il ? Format converti : toujours, il serait illisible sans lui. Sinon, selon NUXT_AUDIO_RENDITION :
 * `auto` → lecture variable selon le navigateur (Ogg, WebM, ALAC…), ou WAV et FLAC au-dessus de 320 kbit/s. Un MP3
 * ou un M4A en AAC n'en a jamais besoin : le plus lourd d'entre eux est déjà compressé, et un nouvel encodage
 * lui ferait perdre en qualité. Sans métadonnées audio : non.
 */
export function audioRenditionUseful(metadata: AudioMetadata | null, mode: RenditionMode): boolean {
  if (!metadata) return false
  if (isConvertedAudioContainer(metadata.container)) return true
  if (mode !== 'auto') return mode === 'always'
  if (metadata.playback !== 'broad') return true
  const lossless = metadata.audioCodec === 'lpcm' || metadata.audioCodec === 'flac'
  return lossless && (metadata.bitrate === null || metadata.bitrate > LOSSLESS_MAX_BITRATE)
}

/**
 * Métadonnées d'un son converti après son analyse par ffprobe : codec, fréquence, canaux, débit, et présence de
 * balises ou d'une pochette, gardées dans l'original (`metadataKept` : la fiche avertit).
 */
export function probedAudioMetadata(metadata: AudioMetadata, probe: AudioFileProbe, size: number): AudioMetadata {
  const { audio, duration } = probe
  return {
    ...metadata,
    audioCodec: audio?.codec ?? null,
    sampleRate: audio?.sampleRate ?? null,
    channels: audio?.channels ?? null,
    bitsPerSample: audio?.bitsPerSample ?? null,
    bitrate: probe.bitrate ?? (duration ? Math.round(size * 8 / duration) : null),
    durationEstimated: duration !== null && ESTIMATED_DURATION_CONTAINERS.has(metadata.container),
    hasPicture: probe.picture !== null,
    hasTags: probe.hasTags,
    metadataKept: probe.hasTags || probe.picture !== null,
  }
}

/**
 * Durée exacte d'un son d'après son rendu, écrit en entier : elle remplace celle d'un format converti, ou d'un
 * original dont la durée était inconnue (Ogg chaîné) ou estimée ; débit moyen recalculé s'il en dépendait. Null :
 * rien à corriger.
 */
export function renditionDuration(
  media: { metadata: AudioMetadata, duration: number | null, size: number },
  duration: number | null,
): { duration: number, metadata: AudioMetadata } | null {
  const { metadata } = media
  if (known(duration) === null) return null
  const exact = known(media.duration) !== null && !metadata.durationEstimated
  if (exact && !isConvertedAudioContainer(metadata.container)) return null
  const bitrate = metadata.durationEstimated || metadata.bitrate === null ? Math.round(media.size * 8 / duration!) : metadata.bitrate
  return { duration: duration!, metadata: { ...metadata, durationEstimated: false, bitrate } }
}

export interface AudioPlanInput {
  container: AudioContainer
  metadata: AudioMetadata | null
  /** Durée enregistrée à l'envoi (s), null si inconnue. */
  duration: number | null
  probe: AudioFileProbe
  hasPoster: boolean
  mode: RenditionMode
  /** Rendus déjà produits pour ce fichier (reprise d'une tâche interrompue, copie d'un média). */
  existing: readonly RenditionName[]
}

export interface AudioJobPlan {
  /** Échec immédiat, null sinon. */
  failure: VideoJobErrorCode | null
  /** Étapes à faire, dans l'ordre (sans `probe` ni `verify`). */
  steps: JobStep[]
  copy: boolean
  channels: 1 | 2
  /** Durée de référence (s) des vérifications et du délai ; null si rien de fiable n'est connu. */
  duration: number | null
  /** Référence estimée : tolérance élargie. */
  estimated: boolean
}

function known(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null
}

function copyable(container: AudioContainer, probe: AudioFileProbe): boolean {
  const audio = probe.audio
  return isConvertedAudioContainer(container)
    && audio?.codec === 'mp4a'
    && audio.profile !== null && COPY_PROFILES.has(audio.profile)
    && audio.channels !== null && audio.channels <= 2
    && audio.sampleRate !== null && audio.sampleRate <= COPY_MAX_SAMPLE_RATE
    && (probe.bitrate === null || probe.bitrate <= COPY_MAX_BITRATE)
}

export function planAudioJob(input: AudioPlanInput): AudioJobPlan {
  const { probe, container } = input
  const converted = isConvertedAudioContainer(container)
  const probed = known(probe.duration)
  // Durée inconnue du lecteur d'A1 (Ogg chaîné : plusieurs morceaux bout à bout) : celle de ffprobe ne vaut que pour
  // le dernier morceau, elle ne sert pas de référence.
  const chained = !converted && known(input.duration) === null
  const duration = chained ? null : probed ?? known(input.duration)
  const plan: AudioJobPlan = {
    failure: null,
    steps: [],
    copy: copyable(container, probe),
    channels: probe.audio?.channels === 1 ? 1 : 2,
    duration,
    estimated: ESTIMATED_DURATION_CONTAINERS.has(container) || probed === null || input.metadata?.durationEstimated === true,
  }
  if (!probe.audio) return { ...plan, failure: 'NO_AUDIO_TRACK' }
  if (duration !== null && duration > AUDIO_MAX_DURATION) return { ...plan, failure: 'TOO_LONG' }
  if (audioRenditionUseful(input.metadata, input.mode) && !input.existing.includes('aac')) plan.steps.push('audio')
  // Pochette des formats acceptés tels quels : déjà reprise à l'envoi (A1-2).
  if (converted && probe.picture !== null && !input.hasPoster) plan.steps.push('poster')
  return plan
}
