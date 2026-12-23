import type { PlayableAudioContainer } from '#shared/utils/audio'

/**
 * Résultat commun des lecteurs d'en-têtes audio (mpeg.ts, flac.ts, ogg.ts, riff.ts, et pistes son des lecteurs
 * ISO BMFF et EBML dans probe.ts). Aucun décodage : quelques lectures bornées par fichier.
 */
export interface AudioAnalysis {
  container: PlayableAudioContainer
  audioCodec: string
  codecs: string | null
  sampleRate: number | null
  channels: number | null
  bitsPerSample: number | null
  /** Secondes, null si inconnue. */
  duration: number | null
  durationEstimated: boolean
  /** Débit moyen connu par le format (octets du son seul), sinon calculé d'après la taille du fichier. */
  bitrate?: number | null
  hasPicture: boolean
  hasTags: boolean
}

/**
 * Lecture refusée : `unreadable` (structure incohérente, bornes dépassées : 422), `unsupported` (format reconnu
 * mais pas accepté : MPEG couches I et II, Speex, son chiffré : 415), `retype` (autre type que celui annoncé : M4A
 * avec une piste vidéo, Ogg avec un flux Theora, FLAC ou AAC brut précédé d'une balise ID3 : `mimeType`).
 */
export class AudioProbeError extends Error {
  constructor(readonly reason: 'unreadable' | 'unsupported' | 'retype', detail: string, readonly mimeType: string | null = null) {
    super(detail)
    this.name = 'AudioProbeError'
  }
}

export function unreadableAudio(detail: string): AudioProbeError {
  return new AudioProbeError('unreadable', detail)
}

export function unsupportedAudio(detail: string): AudioProbeError {
  return new AudioProbeError('unsupported', detail)
}

export function retypedAudio(mimeType: string, detail: string): AudioProbeError {
  return new AudioProbeError('retype', detail, mimeType)
}

/** Éléments visités au plus par lecteur (pages Ogg, morceaux RIFF, blocs FLAC, trames ID3). */
export const MAX_AUDIO_ELEMENTS = 10_000
