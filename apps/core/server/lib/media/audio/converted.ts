import { AUDIO_CONTAINER_BY_MIME, type AudioMetadata, type ConvertedAudioContainer, isConvertedAudioContainer } from '#shared/utils/audio'
import { probeWebm } from '../video/ebml'
import { probeIsoBmff } from '../video/isobmff'
import { type ByteSource, VideoProbeError } from '../video/source'
import { unreadableAudio, unsupportedAudio } from './analysis'
import { readAsfHeader } from './asf'
import { adtsFrameHeader, id3Header, sameAdtsStream } from './mpeg-frame'

/**
 * Sons convertis par le traitement (.claude/architecture-audio-a2.md, DA17 et DA18) : AIFF, WMA, AMR, AAC brut, CAF,
 * Matroska et 3GP. À l'envoi, seules deux questions se posent, sur les en-têtes : un conteneur partagé avec la
 * vidéo porte-t-il une image, et le fichier est-il à refuser à coup sûr ? Durée, codec, fréquence et canaux
 * viennent de ffprobe, dans la tâche. Pures, testées.
 */

/** Conteneur converti d'un type détecté ; null pour un conteneur lu tel quel ou un autre type. */
export function convertedAudioContainerFor(mimeType: string): ConvertedAudioContainer | null {
  const container = Object.hasOwn(AUDIO_CONTAINER_BY_MIME, mimeType) ? AUDIO_CONTAINER_BY_MIME[mimeType]! : null
  return container && isConvertedAudioContainer(container) ? container : null
}

/**
 * Métadonnées d'un son converti à l'envoi : tout reste inconnu jusqu'à l'étape `probe` de la tâche. `playback:
 * 'none'` : l'original n'est jamais proposé à `<audio>` ; `prepared: []` : examiné, rien à préparer.
 */
export function convertedAudioMetadata(container: ConvertedAudioContainer): AudioMetadata {
  return {
    container,
    audioCodec: null,
    codecs: null,
    sampleRate: null,
    channels: null,
    bitsPerSample: null,
    bitrate: null,
    durationEstimated: false,
    playback: 'none',
    hasPicture: false,
    hasTags: false,
    prepared: [],
    metadataKept: false,
  }
}

/** Le fichier porte du son et aucune image ? Lecture des pistes d'après les en-têtes. */
const SOUND_ONLY: Readonly<Record<string, { type: string, test: (source: ByteSource) => Promise<boolean> }>> = {
  'video/x-matroska': { type: 'audio/x-matroska', test: matroskaSoundOnly },
  'video/3gpp': { type: 'audio/3gpp', test: isoSoundOnly },
  'video/3gpp2': { type: 'audio/3gpp', test: isoSoundOnly },
  'video/x-ms-wmv': { type: 'audio/x-ms-wma', test: asfSoundOnly },
}

async function matroskaSoundOnly(source: ByteSource): Promise<boolean> {
  const { tracks } = await probeWebm(source, 'matroska')
  return tracks.some(track => track.type === 'audio') && !tracks.some(track => track.type === 'video')
}

async function isoSoundOnly(source: ByteSource): Promise<boolean> {
  const { tracks } = await probeIsoBmff(source)
  return tracks.some(track => track.handler === 'soun') && !tracks.some(track => track.handler === 'vide')
}

async function asfSoundOnly(source: ByteSource): Promise<boolean> {
  const { hasAudio, hasVideo } = await readAsfHeader(source)
  return hasAudio && !hasVideo
}

/**
 * Type audio d'un fichier reconnu comme une vidéo convertie mais sans piste vidéo ; null s'il en porte une, si
 * son type n'est pas concerné, ou si ses en-têtes sont illisibles ici (la tâche tranchera, comme avant).
 */
export async function soundOnlyType(source: ByteSource, mimeType: string): Promise<string | null> {
  const candidate = Object.hasOwn(SOUND_ONLY, mimeType) ? SOUND_ONLY[mimeType]! : null
  if (!candidate) return null
  try {
    return await candidate.test(source) ? candidate.type : null
  }
  catch (error) {
    if (error instanceof VideoProbeError) return null
    throw error
  }
}

/** Trames ADTS consécutives exigées (ou suite plus courte qui finit exactement à la fin du fichier). */
const ADTS_FRAMES = 4

/** AAC brut : suite de trames du même flux après la balise ID3 éventuelle. */
async function checkAdts(source: ByteSource): Promise<void> {
  let offset = id3Header(await source.read(0, 10))?.length ?? 0
  let previous: ReturnType<typeof adtsFrameHeader> = null
  for (let count = 0; count < ADTS_FRAMES; count++) {
    if (count > 0 && offset === source.size) return
    const frame = adtsFrameHeader(await source.read(offset, 7))
    if (!frame || (previous && !sameAdtsStream(previous, frame))) throw unreadableAudio('No AAC frames found.')
    previous = frame
    offset += frame.length
  }
}

/**
 * Refus certains dès l'envoi (`AudioProbeError`) : AAC brut sans suite de trames, WMA protégé. Les autres formats
 * ont une signature fixe : un contenu illisible échoue dans la tâche, avec un code affiché dans la fiche.
 */
export async function inspectConvertedAudio(source: ByteSource, container: ConvertedAudioContainer): Promise<void> {
  if (container === 'aac') return checkAdts(source)
  if (container !== 'wma') return
  let encrypted: boolean
  try {
    encrypted = (await readAsfHeader(source)).encrypted
  }
  catch (error) {
    if (error instanceof VideoProbeError) throw unreadableAudio(error.message)
    throw error
  }
  if (encrypted) throw unsupportedAudio('Protected (encrypted) audio is not accepted.')
}
