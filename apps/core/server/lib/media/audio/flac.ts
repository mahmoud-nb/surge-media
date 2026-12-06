import { type ByteSource, MAX_READ_LENGTH } from '../video/source'
import { type AudioAnalysis, MAX_AUDIO_ELEMENTS, unreadableAudio } from './analysis'
import { leadingId3 } from './id3'
import { readVorbisComments } from './vorbis-comment'

/**
 * FLAC natif (RFC 9639) : signature `fLaC`, blocs de métadonnées (`STREAMINFO` en premier, puis `SEEKTABLE`,
 * `VORBIS_COMMENT`, `PICTURE`, `PADDING`, `APPLICATION`, `CUESHEET`), puis la première trame. Une balise ID3
 * en tête est tolérée (retirée à la préparation). Pure, testée.
 */

export interface StreamInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  /** Nombre d'échantillons par canal ; 0 = inconnu. */
  totalSamples: number
}

/** Bloc `STREAMINFO` (34 octets) ; null si la fréquence est nulle (invalide). */
export function parseStreamInfo(body: Buffer): StreamInfo | null {
  if (body.length < 34) return null
  const sampleRate = (body[10]! << 12) | (body[11]! << 4) | (body[12]! >> 4)
  if (sampleRate === 0) return null
  return {
    sampleRate,
    channels: ((body[12]! >> 1) & 0x07) + 1,
    bitsPerSample: (((body[12]! & 0x01) << 4) | (body[13]! >> 4)) + 1,
    totalSamples: (body[13]! & 0x0F) * 2 ** 32 + body.readUInt32BE(14),
  }
}

const BLOCK = { STREAMINFO: 0, VORBIS_COMMENT: 4, PICTURE: 6, INVALID: 127 } as const

export async function analyzeFlac(source: ByteSource): Promise<AudioAnalysis> {
  const { end: start, tags } = await leadingId3(source)
  if ((await source.read(start, 4)).toString('latin1') !== 'fLaC') throw unreadableAudio('Missing FLAC signature.')
  let hasTags = tags.hasTags
  let hasPicture = tags.hasPicture
  let info: StreamInfo | null = null
  let position = start + 4
  for (let blocks = 0; ; blocks++) {
    if (blocks >= MAX_AUDIO_ELEMENTS) throw unreadableAudio('Too many FLAC metadata blocks.')
    const head = await source.read(position, 4)
    if (head.length < 4) throw unreadableAudio('Truncated FLAC metadata block.')
    const last = (head[0]! & 0x80) !== 0
    const type = head[0]! & 0x7F
    const length = head.readUIntBE(1, 3)
    const body = position + 4
    if (body + length > source.size) throw unreadableAudio('FLAC metadata block exceeds the file.')
    if ((blocks === 0) !== (type === BLOCK.STREAMINFO) || type === BLOCK.INVALID) throw unreadableAudio('Invalid FLAC metadata blocks (STREAMINFO must come first, once).')
    if (type === BLOCK.STREAMINFO) {
      info = length >= 34 ? parseStreamInfo(await source.read(body, 34)) : null
      if (!info) throw unreadableAudio('Invalid FLAC STREAMINFO block.')
    }
    else if (type === BLOCK.VORBIS_COMMENT) {
      const read = Math.min(length, MAX_READ_LENGTH)
      const comments = readVorbisComments(await source.read(body, read), 0, read === length)
      if (!comments) throw unreadableAudio('Invalid FLAC comment block.')
      hasTags ||= comments.count > 0 || comments.truncated
      hasPicture ||= comments.hasPicture
    }
    else if (type === BLOCK.PICTURE) hasPicture = true
    position = body + length
    if (last) break
  }
  // Première trame : synchronisation sur 14 bits (0xFFF8, ou 0xFFF9 pour une taille de bloc variable).
  const sync = await source.read(position, 2)
  if (sync.length < 2 || sync[0] !== 0xFF || (sync[1]! & 0xFE) !== 0xF8) throw unreadableAudio('No FLAC frame after the metadata.')
  const { sampleRate, channels, bitsPerSample, totalSamples } = info!
  return {
    container: 'flac',
    audioCodec: 'flac',
    codecs: 'flac',
    sampleRate,
    channels,
    bitsPerSample,
    duration: totalSamples > 0 ? totalSamples / sampleRate : null,
    durationEstimated: false,
    hasPicture,
    hasTags,
  }
}
