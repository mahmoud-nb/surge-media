/**
 * En-têtes de trame MPEG audio (ISO/IEC 11172-3, 13818-3 et « MPEG 2.5 ») et en-tête de balise ID3v2 : fonctions
 * pures sur un tampon, partagées par la reconnaissance du type (sniff.ts, premiers octets) et le lecteur MP3
 * (mpeg.ts). Testées.
 */

export interface MpegFrameHeader {
  /** 1 (MPEG-1), 2 (MPEG-2), 2.5 (MPEG 2.5). */
  version: 1 | 2 | 2.5
  layer: 1 | 2 | 3
  /** bit/s. */
  bitrate: number
  sampleRate: number
  channels: 1 | 2
  /** Octets de la trame, en-tête compris. */
  length: number
  samplesPerFrame: number
}

const BITRATES_KBPS: Record<string, readonly number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
const SAMPLE_RATES: Record<string, readonly number[]> = {
  1: [44_100, 48_000, 32_000],
  2: [22_050, 24_000, 16_000],
  2.5: [11_025, 12_000, 8_000],
}

/**
 * En-tête de trame à `offset`, ou null s'il n'est pas valide : synchronisation sur 11 bits, version, couche,
 * débit (ni « libre » ni invalide), fréquence et accentuation non réservés. L'en-tête d'un flux ADTS (AAC brut,
 * couche « 0 ») n'en est pas un.
 */
export function mpegFrameHeader(buffer: Buffer, offset = 0): MpegFrameHeader | null {
  if (offset < 0 || offset + 4 > buffer.length) return null
  const b1 = buffer[offset + 1]!
  const b2 = buffer[offset + 2]!
  const b3 = buffer[offset + 3]!
  if (buffer[offset] !== 0xFF || (b1 & 0xE0) !== 0xE0) return null
  const versionBits = (b1 >> 3) & 0x03
  const layerBits = (b1 >> 1) & 0x03
  const bitrateIndex = b2 >> 4
  const rateIndex = (b2 >> 2) & 0x03
  if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3 || (b3 & 0x03) === 2) return null
  const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 2.5
  const layer = (4 - layerBits) as 1 | 2 | 3
  const bitrate = BITRATES_KBPS[`${version === 1 ? 1 : 2}-${layer}`]![bitrateIndex]! * 1000
  const sampleRate = SAMPLE_RATES[String(version)]![rateIndex]!
  const padding = (b2 >> 1) & 0x01
  const samplesPerFrame = layer === 1 ? 384 : layer === 2 || version === 1 ? 1152 : 576
  const length = layer === 1
    ? (Math.floor(12 * bitrate / sampleRate) + padding) * 4
    : Math.floor(samplesPerFrame / 8 * bitrate / sampleRate) + padding
  return { version, layer, bitrate, sampleRate, channels: b3 >> 6 === 3 ? 1 : 2, length, samplesPerFrame }
}

/** Deux trames de même flux (version, couche et fréquence identiques). */
export function sameMpegStream(a: MpegFrameHeader, b: MpegFrameHeader): boolean {
  return a.version === b.version && a.layer === b.layer && a.sampleRate === b.sampleRate
}

/** En-tête d'un flux ADTS (AAC brut) : synchronisation sur 12 bits, couche à 0. */
export function isAdtsHeader(buffer: Buffer, offset = 0): boolean {
  return offset + 2 <= buffer.length && buffer[offset] === 0xFF && (buffer[offset + 1]! & 0xF6) === 0xF0
}

export interface AdtsFrameHeader {
  /** Position dans la table des fréquences d'échantillonnage (0 à 12). */
  rate: number
  profile: number
  /** Octets de la trame, en-tête compris. */
  length: number
}

/**
 * En-tête de trame ADTS (ISO/IEC 13818-7, 14496-3) à `offset`, ou null s'il n'est pas valide : fréquence non
 * réservée, trame plus longue que son en-tête (7 octets, 9 avec un contrôle). Les deux bits de couche, à 0,
 * sont interdits dans un MP3 : les deux formats ne se confondent pas.
 */
export function adtsFrameHeader(buffer: Buffer, offset = 0): AdtsFrameHeader | null {
  if (offset < 0 || offset + 7 > buffer.length || !isAdtsHeader(buffer, offset)) return null
  const rate = (buffer[offset + 2]! >> 2) & 0x0F
  if (rate > 12) return null
  const length = ((buffer[offset + 3]! & 0x03) << 11) | (buffer[offset + 4]! << 3) | (buffer[offset + 5]! >> 5)
  const header = buffer[offset + 1]! & 0x01 ? 7 : 9
  return length > header ? { rate, profile: buffer[offset + 2]! >> 6, length } : null
}

/** Deux trames ADTS d'un même flux (profil et fréquence identiques). */
export function sameAdtsStream(a: AdtsFrameHeader, b: AdtsFrameHeader): boolean {
  return a.rate === b.rate && a.profile === b.profile
}

export interface Id3Header {
  /** Version principale : 2, 3 ou 4. */
  major: number
  flags: number
  /** Octets de la balise entière, en-tête et pied de page compris. */
  length: number
}

/** Entier « syncsafe » (7 bits utiles par octet) sur 4 octets ; null si un octet a son bit fort à 1. */
export function syncsafe(buffer: Buffer, offset: number): number | null {
  let value = 0
  for (let i = 0; i < 4; i++) {
    const byte = buffer[offset + i]
    if (byte === undefined || byte & 0x80) return null
    value = value * 128 + byte
  }
  return value
}

/** En-tête de balise ID3v2 à `offset` (version 2 à 4, taille « syncsafe » valide), ou null. */
export function id3Header(buffer: Buffer, offset = 0): Id3Header | null {
  if (offset + 10 > buffer.length || buffer.toString('latin1', offset, offset + 3) !== 'ID3') return null
  const major = buffer[offset + 3]!
  const revision = buffer[offset + 4]!
  const flags = buffer[offset + 5]!
  if (major < 2 || major > 4 || revision === 0xFF) return null
  // Drapeaux définis : 2 (v2.2), 3 (v2.3) ou 4 (v2.4) bits de poids fort.
  if (flags & (0xFF >> (major === 2 ? 2 : major === 3 ? 3 : 4))) return null
  const size = syncsafe(buffer, offset + 6)
  if (size === null) return null
  const footer = major === 4 && (flags & 0x10) !== 0
  return { major, flags, length: 10 + size + (footer ? 10 : 0) }
}
