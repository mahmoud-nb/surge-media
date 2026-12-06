/**
 * Audio (.claude/architecture-audio.md, A1) : métadonnées techniques extraites des en-têtes du fichier (aucun
 * décodage) et règles de compatibilité de lecture. Partagé par le serveur (gestionnaire audio) et l'interface
 * (fiche du média). Fonctions pures, testées.
 */

/** Conteneurs servis tels quels et lus par `<audio>`. */
export const AUDIO_CONTAINERS = ['mp3', 'm4a', 'ogg', 'webm', 'wav', 'flac'] as const
export type AudioContainer = (typeof AUDIO_CONTAINERS)[number]

/** Conteneur d'un type MIME audio accepté (détecté d'après le contenu). */
export const AUDIO_CONTAINER_BY_MIME: Readonly<Record<string, AudioContainer>> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
}

/**
 * Compatibilité de lecture (§ 2 de l'étude) : `broad` = lu par les navigateurs courants (MP3, AAC dans M4A,
 * FLAC natif, WAV en PCM entier) ; `variable` = selon le navigateur (Ogg et WebM : Safari ne lit l'Ogg que
 * depuis la 18.4 ; ALAC, AC-3, WAV compressé ou flottant…). Indication, jamais un refus.
 */
export const AUDIO_PLAYBACK_LEVELS = ['broad', 'variable'] as const
export type AudioPlayback = (typeof AUDIO_PLAYBACK_LEVELS)[number]

/**
 * Préparation à l'envoi (A1-2, sans réencodage) : `metadata` = métadonnées descriptives retirées (liste de ce
 * qui est conservé) ; `poster` = pochette intégrée retirée du fichier et devenue l'image d'affiche ;
 * `faststart` = index d'un M4A placé avant les données (lecture sans aller chercher la fin du fichier).
 */
export const AUDIO_PREPARATIONS = ['metadata', 'poster', 'faststart'] as const
export type AudioPreparation = (typeof AUDIO_PREPARATIONS)[number]

/** Fréquence d'échantillonnage maximale admise (contrôle de cohérence : rien n'est décodé). */
export const AUDIO_MAX_SAMPLE_RATE = 768_000
/** Canaux au plus (contrôle de cohérence ; Opus et Vorbis en admettent 255). */
export const AUDIO_MAX_CHANNELS = 255

/** Métadonnées d'un son (colonne `Media.metadata`). */
export interface AudioMetadata {
  container: AudioContainer
  /** Codec normalisé (`mp3`, `mp4a`, `alac`, `opus`, `vorbis`, `flac`, `lpcm`, `float`, `adpcm`…). */
  audioCodec: string
  /** Chaîne RFC 6381 (`mp4a.40.2`, `opus`…) quand elle est calculable et utile à l'attribut `type`, sinon null. */
  codecs: string | null
  /** Hz ; null si inconnue. */
  sampleRate: number | null
  channels: number | null
  /** Profondeur (FLAC, WAV, ALAC) ; null pour un codec avec perte ou si inconnue. */
  bitsPerSample: number | null
  /** Débit moyen (bit/s), null si la durée est inconnue. */
  bitrate: number | null
  /** Durée absente du fichier, estimée (MP3 sans en-tête Xing ni VBRI, WebM des navigateurs). */
  durationEstimated: boolean
  playback: AudioPlayback
  /** Pochette intégrée au fichier envoyé (avant la préparation). */
  hasPicture: boolean
  /** Balises descriptives présentes dans le fichier envoyé (ID3, commentaires Vorbis, iTunes, LIST…). */
  hasTags: boolean
  /**
   * Préparation à l'envoi : opérations faites sur le fichier servi ; `[]` = examiné, rien à faire ou préparation
   * impossible ; null = jamais examiné (préparation désactivée).
   */
  prepared: AudioPreparation[] | null
  /**
   * Métadonnées à retirer laissées dans le fichier servi : préparation impossible (Ogg chaîné ou multiplexé, MP4
   * fragmenté, vérification en échec). Avertissement « métadonnées conservées » dans la fiche.
   */
  metadataKept: boolean
}

/** Codecs MPEG-4 Audio lus partout : AAC LC, HE-AAC, HE-AAC v2 ; MP3 dans MP4. */
const BROAD_MP4_CODECS = new Set(['mp4a.40.2', 'mp4a.40.5', 'mp4a.40.29', 'mp4a.69', 'mp4a.6B', 'mp3'])

/** Compatibilité de lecture d'un conteneur et de son codec (`codecs` : chaîne RFC 6381 éventuelle). */
export function audioPlayback(container: AudioContainer, audioCodec: string, codecs: string | null): AudioPlayback {
  switch (container) {
    case 'mp3': return audioCodec === 'mp3' ? 'broad' : 'variable'
    case 'flac': return audioCodec === 'flac' ? 'broad' : 'variable'
    case 'wav': return audioCodec === 'lpcm' ? 'broad' : 'variable'
    case 'm4a': return (audioCodec === 'mp4a' || audioCodec === 'mp3') && codecs !== null && BROAD_MP4_CODECS.has(codecs) ? 'broad' : 'variable'
    default: return 'variable'
  }
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

/** Métadonnées audio d'un média (colonne JSON), ou null si elles manquent ou sont d'une autre forme. */
export function audioMetadata(metadata: unknown): AudioMetadata | null {
  if (!metadata || typeof metadata !== 'object') return null
  const value = metadata as Partial<AudioMetadata>
  if (!(AUDIO_CONTAINERS as readonly unknown[]).includes(value.container) || typeof value.audioCodec !== 'string') return null
  return {
    container: value.container as AudioContainer,
    audioCodec: value.audioCodec,
    codecs: typeof value.codecs === 'string' ? value.codecs : null,
    sampleRate: positiveInteger(value.sampleRate),
    channels: positiveInteger(value.channels),
    bitsPerSample: positiveInteger(value.bitsPerSample),
    bitrate: positiveInteger(value.bitrate),
    durationEstimated: value.durationEstimated === true,
    playback: value.playback === 'broad' ? 'broad' : 'variable',
    hasPicture: value.hasPicture === true,
    hasTags: value.hasTags === true,
    prepared: Array.isArray(value.prepared)
      ? AUDIO_PREPARATIONS.filter(operation => (value.prepared as unknown[]).includes(operation))
      : null,
    metadataKept: value.metadataKept === true,
  }
}

/**
 * Type MIME d'une source `<audio>`, avec les codecs s'ils sont utiles (`audio/ogg; codecs="opus"`). MP3, WAV
 * et FLAC natif sont annoncés sans codecs : leur type suffit, et un paramètre mal reconnu ferait ignorer la
 * source par le navigateur.
 */
export function audioSourceType(mimeType: string, codecs: string | null): string {
  const withCodecs = mimeType === 'audio/mp4' || mimeType === 'audio/ogg' || mimeType === 'audio/webm'
  return withCodecs && codecs ? `${mimeType}; codecs="${codecs}"` : mimeType
}
