import { type ByteSource, MAX_READ_LENGTH } from '../video/source'
import { type AudioAnalysis, MAX_AUDIO_ELEMENTS, unreadableAudio } from './analysis'
import { id3Frames } from './id3'
import { id3Header } from './mpeg-frame'

/**
 * WAV (RIFF `WAVE`) : morceaux `fmt ` (format, canaux, fréquence, profondeur ; `WAVE_FORMAT_EXTENSIBLE` et son
 * GUID), `fact`, `data`, et les morceaux de balises (`LIST`, `bext`, `iXML`, `id3 `, `_PMX`). Les données ne sont
 * jamais lues. Pure, testée.
 */

/** Codes de format (`wFormatTag`) → codec normalisé. */
const WAVE_FORMATS: Record<number, string> = {
  0x0001: 'lpcm',
  0x0002: 'adpcm',
  0x0003: 'float',
  0x0006: 'alaw',
  0x0007: 'mulaw',
  0x0011: 'adpcm',
  0x0031: 'gsm',
  0x0055: 'mp3',
}
const EXTENSIBLE = 0xFFFE
/** Morceaux de métadonnées descriptives (retirés à la préparation). */
const TAG_CHUNKS = new Set(['LIST', 'bext', 'iXML', 'id3 ', 'ID3 ', '_PMX', 'DISP'])

interface Format {
  codec: string
  channels: number
  sampleRate: number
  byteRate: number
  blockAlign: number
  bitsPerSample: number
}

function parseFormat(body: Buffer): Format {
  if (body.length < 16) throw unreadableAudio('Truncated WAV format chunk.')
  let tag = body.readUInt16LE(0)
  let bitsPerSample = body.readUInt16LE(14)
  if (tag === EXTENSIBLE) {
    if (body.length < 40) throw unreadableAudio('Truncated WAV extensible format.')
    // Profondeur utile, puis le code de format dans les deux premiers octets du GUID du sous-format.
    bitsPerSample = body.readUInt16LE(18) || bitsPerSample
    tag = body.readUInt16LE(24)
  }
  return {
    codec: WAVE_FORMATS[tag] ?? `0x${tag.toString(16).padStart(4, '0')}`,
    channels: body.readUInt16LE(2),
    sampleRate: body.readUInt32LE(4),
    byteRate: body.readUInt32LE(8),
    blockAlign: body.readUInt16LE(12),
    bitsPerSample,
  }
}

export async function analyzeWav(source: ByteSource): Promise<AudioAnalysis> {
  const head = await source.read(0, 12)
  if (head.length < 12 || head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') throw unreadableAudio('Not a WAV file.')
  // Taille RIFF absente ou fausse (fichier écrit en flux) : jusqu'à la fin du fichier.
  const declared = head.readUInt32LE(4)
  const riffEnd = declared >= 4 && 8 + declared <= source.size ? 8 + declared : source.size
  let format: Format | null = null
  let data: { size: number } | null = null
  let samples: number | null = null
  let hasTags = false
  let hasPicture = false
  let position = 12
  for (let chunks = 0; position + 8 <= riffEnd; chunks++) {
    if (chunks >= MAX_AUDIO_ELEMENTS) throw unreadableAudio('Too many WAV chunks.')
    const chunk = await source.read(position, 8)
    if (chunk.length < 8) break
    const id = chunk.toString('latin1', 0, 4)
    const size = chunk.readUInt32LE(4)
    const body = position + 8
    if (id === 'data') {
      // Taille nulle ou maximale, ou au-delà du fichier (WAV écrit en flux) : les données vont jusqu'à la fin.
      const streamed = size === 0 || size === 0xFFFFFFFF || body + size > source.size
      data = { size: streamed ? source.size - body : size }
      if (streamed) break
    }
    else if (body + size > riffEnd) {
      break
    }
    else if (id === 'fmt ') {
      if (size > MAX_READ_LENGTH) throw unreadableAudio('WAV format chunk too large.')
      format = parseFormat(await source.read(body, size))
    }
    else if (id === 'fact' && size >= 4) {
      samples = (await source.read(body, 4)).readUInt32LE(0)
    }
    else if (TAG_CHUNKS.has(id)) {
      hasTags = true
      if (id === 'id3 ' || id === 'ID3 ') {
        const header = id3Header(await source.read(body, 10))
        if (header && header.length <= size) hasPicture ||= (await id3Frames(source, body, header)).hasPicture
      }
    }
    // Morceaux alignés sur 2 octets.
    position = body + size + (size & 1)
  }
  if (!format) throw unreadableAudio('Missing WAV format chunk.')
  if (!data) throw unreadableAudio('Missing WAV data chunk.')
  const { codec, channels, sampleRate, byteRate, blockAlign } = format
  if (channels < 1 || sampleRate < 1 || blockAlign < 1) throw unreadableAudio('Invalid WAV format.')

  const pcm = codec === 'lpcm' || codec === 'float'
  // PCM : octets par seconde déduits du format ; codecs compressés : nombre d'échantillons (`fact`) s'il existe.
  const bytesPerSecond = pcm ? sampleRate * blockAlign : byteRate
  const duration = !pcm && samples
    ? samples / sampleRate
    : bytesPerSecond > 0 ? data.size / bytesPerSecond : null
  return {
    container: 'wav',
    audioCodec: codec,
    codecs: null,
    sampleRate,
    channels,
    bitsPerSample: pcm && format.bitsPerSample > 0 ? format.bitsPerSample : null,
    duration: duration && duration > 0 ? duration : null,
    durationEstimated: false,
    bitrate: pcm ? bytesPerSecond * 8 : duration ? Math.round(data.size * 8 / duration) : null,
    hasPicture,
    hasTags,
  }
}
