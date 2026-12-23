import type { ByteSource } from '../video/source'
import { type AudioAnalysis, retypedAudio, unreadableAudio, unsupportedAudio } from './analysis'
import { type LeadingId3, leadingId3 } from './id3'
import { adtsFrameHeader, mpegFrameHeader, type MpegFrameHeader, sameMpegStream } from './mpeg-frame'

/**
 * MP3 (MPEG-1, MPEG-2 et MPEG 2.5, couche III) : balises ID3v2 en tête, première trame, en-tête Xing / Info
 * (LAME) ou VBRI, balises de fin (ID3v1, APEv2, Lyrics3). Aucune trame décodée. Pure, testée.
 *
 * Durée : nombre de trames de l'en-tête Xing ou VBRI × échantillons par trame ÷ fréquence ; sans lui (débit
 * constant supposé) : octets du son × 8 ÷ débit de la première trame, marquée estimée.
 */

/** Octets examinés après les balises pour trouver la première trame (données parasites, bourrage). */
const FRAME_SEARCH = 64 * 1024
/** Lecture de la recherche : la zone examinée, plus de quoi suivre quatre trames depuis sa fin. */
const SEARCH_READ = FRAME_SEARCH + 8 * 1024
/** Trames consécutives exigées (moins seulement depuis le début du son, jusqu'exactement à sa fin). */
const MIN_FRAMES = 4

/**
 * Première trame d'une suite d'au moins `MIN_FRAMES` trames du même flux à `offset` (ou d'une suite plus courte
 * qui commence au début du son et finit exactement à `limit`, sa fin dans le tampon : fichier très court) ;
 * null sinon. Une trame isolée trouvée plus loin, après des octets illisibles, ne suffit pas.
 */
function frameRun(buffer: Buffer, offset: number, limit: number): MpegFrameHeader | null {
  const first = mpegFrameHeader(buffer, offset)
  if (!first) return null
  let position = offset
  let frame = first
  for (let count = 1; ; count++) {
    position += frame.length
    if (count >= MIN_FRAMES || (offset === 0 && position === limit)) return first
    const next = mpegFrameHeader(buffer, position)
    if (!next || !sameMpegStream(first, next)) return null
    frame = next
  }
}

/** Fin du son : avant les balises de fin (ID3v1 en dernier, APEv2 et Lyrics3 avant lui), jamais avant `start`. */
async function trailingTags(source: ByteSource, start: number): Promise<{ end: number, hasTags: boolean, kinds: string[] }> {
  let end = source.size
  let hasTags = false
  const kinds: string[] = []
  for (let count = 0; count < 4; count++) {
    if (end === source.size && end - start >= 128 && (await source.read(end - 128, 3)).toString('latin1') === 'TAG') {
      end -= 128
      hasTags = true
      kinds.push('ID3v1')
      continue
    }
    if (end - start >= 32) {
      const footer = await source.read(end - 32, 32)
      if (footer.toString('latin1', 0, 8) === 'APETAGEX') {
        // Taille : éléments et pied de page, sans l'en-tête facultatif (bit 31 des drapeaux).
        const total = footer.readUInt32LE(12) + (footer.readUInt32LE(20) & 0x80000000 ? 32 : 0)
        if (total >= 32 && total <= end - start) {
          end -= total
          hasTags = true
          kinds.push('APEv2')
          continue
        }
      }
    }
    if (end - start >= 15) {
      const lyrics = (await source.read(end - 15, 15)).toString('latin1')
      const size = /^\d{6}LYRICS200$/.test(lyrics) ? Number(lyrics.slice(0, 6)) + 15 : 0
      if (size > 15 && size <= end - start) {
        end -= size
        hasTags = true
        kinds.push('Lyrics3')
        continue
      }
    }
    break
  }
  return { end, hasTags, kinds }
}

/** Nombre de trames (et d'octets) annoncé par un en-tête Xing / Info ou VBRI dans la première trame. */
function frameCount(buffer: Buffer, offset: number, frame: MpegFrameHeader): { frames: number, bytes: number | null } | null {
  // Informations annexes de la couche III après l'en-tête de 4 octets : MPEG-1 17 ou 32 octets, MPEG-2 9 ou 17.
  const sideInfo = frame.version === 1 ? (frame.channels === 1 ? 17 : 32) : (frame.channels === 1 ? 9 : 17)
  const xing = offset + 4 + sideInfo
  const tag = buffer.toString('latin1', xing, xing + 4)
  if ((tag === 'Xing' || tag === 'Info') && xing + 16 <= buffer.length) {
    const flags = buffer.readUInt32BE(xing + 4)
    if (!(flags & 0x01)) return null
    const frames = buffer.readUInt32BE(xing + 8)
    const bytes = flags & 0x02 ? buffer.readUInt32BE(xing + 12) : null
    return frames > 0 ? { frames, bytes: bytes || null } : null
  }
  const vbri = offset + 4 + 32
  if (buffer.toString('latin1', vbri, vbri + 4) === 'VBRI' && vbri + 18 <= buffer.length) {
    const frames = buffer.readUInt32BE(vbri + 14)
    return frames > 0 ? { frames, bytes: buffer.readUInt32BE(vbri + 10) || null } : null
  }
  return null
}

/** Disposition d'un MP3 : balises de tête, première trame, fin du son, balises de fin. */
export interface MpegLayout {
  leading: LeadingId3
  /** Position absolue de la première trame (suite de trames vérifiée). */
  audioStart: number
  /** Fin du son (avant les balises de fin). */
  audioEnd: number
  /** Balises de fin trouvées (`ID3v1`, `APEv2`, `Lyrics3`). */
  trailing: string[]
  first: MpegFrameHeader
  /** Octets examinés depuis la première trame (en-tête Xing / VBRI). */
  buffer: Buffer
  offset: number
}

/** Disposition d'un MP3 (voir `analyzeMpeg`) ; lève comme lui pour un fichier illisible ou refusé. */
export async function mpegLayout(source: ByteSource): Promise<MpegLayout> {
  const leading = await leadingId3(source)
  const start = leading.end
  const { end: audioEnd, kinds } = await trailingTags(source, start)
  const buffer = await source.read(start, Math.min(SEARCH_READ, audioEnd - start))
  if (buffer.toString('latin1', 0, 4) === 'fLaC') throw retypedAudio('audio/flac', 'FLAC file behind an ID3 tag.')

  const limit = audioEnd - start
  let offset = -1
  let first: MpegFrameHeader | null = null
  for (let position = 0; position + 4 <= buffer.length && position <= FRAME_SEARCH; position++) {
    if (buffer[position] !== 0xFF) continue
    first = frameRun(buffer, position, limit)
    if (first) {
      offset = position
      break
    }
  }
  if (!first) {
    // AAC brut derrière une balise ID3 : converti (audio A2), si le traitement est actif.
    if (adtsFrameHeader(buffer, 0)) throw retypedAudio('audio/aac', 'Raw AAC (ADTS) file behind an ID3 tag.')
    throw unreadableAudio('No MPEG audio frames found.')
  }
  if (first.layer !== 3) throw unsupportedAudio(`MPEG audio layer ${first.layer} is not accepted.`)
  return { leading, audioStart: start + offset, audioEnd, trailing: kinds, first, buffer, offset }
}

export async function analyzeMpeg(source: ByteSource): Promise<AudioAnalysis> {
  const { leading, audioStart, audioEnd, trailing, first, buffer, offset } = await mpegLayout(source)
  const audioBytes = audioEnd - audioStart
  const counted = frameCount(buffer, offset, first)
  const duration = counted
    ? counted.frames * first.samplesPerFrame / first.sampleRate
    : audioBytes * 8 / first.bitrate
  const bytes = counted?.bytes ?? audioBytes
  return {
    container: 'mp3',
    audioCodec: 'mp3',
    codecs: 'mp3',
    sampleRate: first.sampleRate,
    channels: first.channels,
    bitsPerSample: null,
    duration: duration > 0 ? duration : null,
    durationEstimated: counted === null,
    bitrate: duration > 0 ? Math.round(bytes * 8 / duration) : null,
    hasPicture: leading.tags.hasPicture,
    hasTags: leading.tags.hasTags || trailing.length > 0,
  }
}
