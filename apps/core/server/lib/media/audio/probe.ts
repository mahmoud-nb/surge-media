import {
  AUDIO_CONTAINER_BY_MIME,
  AUDIO_MAX_CHANNELS,
  AUDIO_MAX_SAMPLE_RATE,
  type AudioMetadata,
  audioPlayback,
  isConvertedAudioContainer,
  type PlayableAudioContainer,
} from '#shared/utils/audio'
import { probeWebm } from '../video/ebml'
import { probeIsoBmff } from '../video/isobmff'
import { type ByteSource, VideoProbeError, withFileSource } from '../video/source'
import { type AudioAnalysis, retypedAudio, unreadableAudio, unsupportedAudio } from './analysis'
import { analyzeFlac } from './flac'
import { analyzeMpeg } from './mpeg'
import { analyzeOgg } from './ogg'
import { analyzeWav } from './riff'

/**
 * Analyse d'un son par ses seuls en-têtes (.claude/architecture-audio.md § 5, DA3) : durée, codec, fréquence,
 * canaux, profondeur, débit, présence de balises et de pochette. Aucun décodage, aucune dépendance : quelques
 * lectures bornées, mémoire constante, hors de la file des traitements. Pure, testée.
 *
 * MP4 et WebM : lecteurs de la vidéo (pistes son). Un fichier qui porte une piste vidéo est réaffecté au type
 * vidéo (`retype`), un FLAC caché derrière une balise ID3 à `audio/flac`, un Ogg avec un flux Theora à
 * `video/ogg` ; le métier refait alors l'analyse avec le bon gestionnaire.
 */

export { AudioProbeError } from './analysis'

export interface AudioProbe {
  /** Secondes (3 décimales), null si inconnue. */
  duration: number | null
  metadata: AudioMetadata
}

/** Formats d'échantillon d'un son chiffré (morceaux protégés) : jamais lisibles par un navigateur. */
const ENCRYPTED_CODECS = new Set(['drms', 'enca'])
/** Pistes « vidéo » qui ne sont que des images fixes (illustrations des chapitres d'un livre audio M4B). */
const STILL_IMAGE_CODECS = new Set(['jpeg', 'png'])

async function analyzeM4a(source: ByteSource): Promise<AudioAnalysis> {
  const movie = await probeIsoBmff(source)
  if (movie.tracks.some(track => track.handler === 'vide' && track.codec && !STILL_IMAGE_CODECS.has(track.codec))) {
    throw retypedAudio('video/mp4', 'MP4 file with a video track.')
  }
  const sounds = movie.tracks.filter(track => track.handler === 'soun' && track.codec)
  const sound = sounds.find(track => track.enabled) ?? sounds[0]
  if (!sound) throw unreadableAudio('No audio track.')
  if (ENCRYPTED_CODECS.has(sound.codec!)) throw unsupportedAudio('Protected (encrypted) audio is not accepted.')
  return {
    container: 'm4a',
    audioCodec: sound.codec!,
    codecs: sound.codecString,
    sampleRate: sound.sampleRate || null,
    channels: sound.channels || null,
    bitsPerSample: sound.bitsPerSample || null,
    // MP4 fragmenté : durée du film seule (celle d'une piste ne couvre que l'en-tête).
    duration: movie.fragmented ? movie.duration : sound.duration ?? movie.duration,
    durationEstimated: false,
    hasPicture: movie.tags.hasPicture,
    hasTags: movie.tags.hasTags,
  }
}

async function analyzeWebmAudio(source: ByteSource): Promise<AudioAnalysis> {
  const file = await probeWebm(source)
  if (file.tracks.some(track => track.type === 'video')) throw retypedAudio('video/webm', 'WebM file with a video track.')
  const sounds = file.tracks.filter(track => track.type === 'audio')
  const sound = sounds.find(track => track.enabled) ?? sounds[0]
  if (!sound) throw unreadableAudio('No audio track.')
  return {
    container: 'webm',
    audioCodec: sound.codec,
    codecs: sound.codecString,
    sampleRate: sound.sampleRate || null,
    channels: sound.channels || null,
    bitsPerSample: sound.codec === 'flac' || sound.codec === 'lpcm' ? sound.bitsPerSample || null : null,
    duration: file.duration,
    durationEstimated: file.durationEstimated,
    hasPicture: file.hasAttachments,
    hasTags: file.hasTags,
  }
}

const ANALYZERS: Record<PlayableAudioContainer, (source: ByteSource) => Promise<AudioAnalysis>> = {
  mp3: analyzeMpeg,
  m4a: analyzeM4a,
  ogg: analyzeOgg,
  webm: analyzeWebmAudio,
  wav: analyzeWav,
  flac: analyzeFlac,
}

/**
 * Analyse depuis une source d'octets ; `mimeType` = type détecté (sniff.ts) ou réaffecté, l'un des six types lus
 * tels quels. Un conteneur converti (AIFF, WMA… : converted.ts) ou un autre type : illisible ici.
 */
export async function probeAudio(source: ByteSource, mimeType: string): Promise<AudioProbe> {
  const container = Object.hasOwn(AUDIO_CONTAINER_BY_MIME, mimeType) ? AUDIO_CONTAINER_BY_MIME[mimeType]! : null
  if (!container || isConvertedAudioContainer(container)) throw unreadableAudio(`Unsupported audio type ${mimeType}.`)
  let analysis: AudioAnalysis
  try {
    analysis = await ANALYZERS[container](source)
  }
  catch (error) {
    // Lecteurs de la vidéo (MP4, WebM) : même refus qu'un son illisible.
    if (error instanceof VideoProbeError) throw unreadableAudio(error.message)
    throw error
  }

  const { sampleRate, channels } = analysis
  if (sampleRate !== null && (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > AUDIO_MAX_SAMPLE_RATE)) {
    throw unreadableAudio(`Invalid sample rate (${sampleRate} Hz).`)
  }
  if (channels !== null && (!Number.isInteger(channels) || channels < 1 || channels > AUDIO_MAX_CHANNELS)) {
    throw unreadableAudio(`Invalid channel count (${channels}).`)
  }
  const raw = analysis.duration
  if (raw !== null && (!Number.isFinite(raw) || raw < 0)) throw unreadableAudio('Invalid duration.')
  const duration = raw === null ? null : Math.round(raw * 1000) / 1000 || null
  const bitrate = analysis.bitrate !== undefined && analysis.bitrate !== null
    ? analysis.bitrate
    : duration ? Math.round(source.size * 8 / duration) : null

  return {
    duration,
    metadata: {
      container,
      audioCodec: analysis.audioCodec,
      codecs: analysis.codecs,
      sampleRate,
      channels,
      bitsPerSample: analysis.bitsPerSample,
      bitrate: duration ? bitrate : null,
      durationEstimated: duration !== null && analysis.durationEstimated,
      playback: audioPlayback(container, analysis.audioCodec, analysis.codecs),
      hasPicture: analysis.hasPicture,
      hasTags: analysis.hasTags,
      // Renseignés par la préparation à l'envoi (A1-2), après cette analyse.
      prepared: null,
      metadataKept: false,
    },
  }
}

/** Analyse d'un fichier (envoi reçu dans le dossier temporaire). */
export function probeAudioFile(path: string, mimeType: string): Promise<AudioProbe> {
  return withFileSource(path, source => probeAudio(source, mimeType))
}
