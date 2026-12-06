import type { ByteSource } from '../video/source'
import { type AudioAnalysis, MAX_AUDIO_ELEMENTS, retypedAudio, unreadableAudio, unsupportedAudio } from './analysis'
import { parseStreamInfo } from './flac'
import { readVorbisComments } from './vorbis-comment'

/**
 * Ogg audio (RFC 3533) : Opus (RFC 7845), Vorbis (Vorbis I), FLAC (correspondance Ogg du FLAC). Pages de début
 * de flux (une par flux multiplexé), paquets d'en-tête du premier flux audio (identification, commentaires),
 * puis la dernière page du flux en fin de fichier pour la durée. Aucun paquet audio lu. Pure, testée.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let value = i << 24
    for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04C11DB7 : value << 1
    table[i] = value >>> 0
  }
  return table
})()

/** CRC des pages Ogg (polynôme 0x04C11DB7, valeur initiale 0, sans réflexion). */
export function oggCrc(data: Buffer): number {
  let crc = 0
  for (const byte of data) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xFF]!) >>> 0
  return crc
}

export interface OggPageHeader {
  /** 0x01 suite d'un paquet, 0x02 début de flux (BOS), 0x04 fin de flux (EOS). */
  flags: number
  /** Position de granule ; -1 = aucun paquet ne finit dans la page. */
  granule: bigint
  serial: number
  sequence: number
  crc: number
  /** Table des segments (valeurs de laçage). */
  segments: number[]
  headerLength: number
  bodyLength: number
}

/** En-tête de page à `offset` d'un tampon (table des segments comprise), ou null. */
export function oggPageHeader(buffer: Buffer, offset: number): OggPageHeader | null {
  if (offset < 0 || offset + 27 > buffer.length || buffer.toString('latin1', offset, offset + 4) !== 'OggS' || buffer[offset + 4] !== 0) return null
  const count = buffer[offset + 26]!
  if (offset + 27 + count > buffer.length) return null
  const segments = [...buffer.subarray(offset + 27, offset + 27 + count)]
  return {
    flags: buffer[offset + 5]!,
    granule: buffer.readBigInt64LE(offset + 6),
    serial: buffer.readUInt32LE(offset + 14),
    sequence: buffer.readUInt32LE(offset + 18),
    crc: buffer.readUInt32LE(offset + 22),
    segments,
    headerLength: 27 + count,
    bodyLength: segments.reduce((sum, lace) => sum + lace, 0),
  }
}

/** CRC d'une page entière présente dans le tampon. */
export function validOggPage(buffer: Buffer, offset: number, header: OggPageHeader): boolean {
  const end = offset + header.headerLength + header.bodyLength
  if (end > buffer.length) return false
  const page = Buffer.from(buffer.subarray(offset, end))
  page.writeUInt32LE(0, 22)
  return oggCrc(page) === header.crc
}

export type OggStreamKind = 'opus' | 'vorbis' | 'flac' | 'theora' | 'skeleton' | 'other'
type StreamKind = OggStreamKind

const SIGNATURES: [string, StreamKind][] = [
  ['OpusHead', 'opus'],
  ['\x01vorbis', 'vorbis'],
  ['\x7FFLAC', 'flac'],
  ['\x80theora', 'theora'],
  ['fishead\0', 'skeleton'],
]

export function streamKind(packet: Buffer): StreamKind {
  for (const [signature, kind] of SIGNATURES) {
    if (packet.toString('latin1', 0, signature.length) === signature) return kind
  }
  return 'other'
}

/** Taille gardée d'un paquet d'en-tête (le reste d'un paquet de commentaires est une pochette). */
const PACKET_CAP = 1024 * 1024
/** Octets de pages parcourus au plus pour réunir les paquets d'en-tête (pochettes jusqu'à 16 Mio). */
const HEADER_SCAN = 20 * 1024 * 1024
/** Fin du fichier examinée pour la dernière page (une page fait 65 307 octets au plus). */
const TAIL = 128 * 1024

interface Packet {
  data: Buffer
  truncated: boolean
}

export interface OggPage {
  header: OggPageHeader
  /** Octets de l'en-tête (table des segments comprise). */
  head: Buffer
  body: Buffer
  end: number
}

export async function readPage(source: ByteSource, offset: number): Promise<OggPage> {
  const head = await source.read(offset, 27 + 255)
  const header = oggPageHeader(head, 0)
  if (!header) throw unreadableAudio(`Invalid Ogg page at ${offset}.`)
  const body = await source.read(offset + header.headerLength, header.bodyLength)
  if (body.length < header.bodyLength) throw unreadableAudio('Truncated Ogg page.')
  return { header, head: head.subarray(0, header.headerLength), body, end: offset + header.headerLength + header.bodyLength }
}

/** Assemble les paquets d'un flux d'après les valeurs de laçage de ses pages (taille gardée bornée). */
class PacketAssembler {
  readonly packets: Packet[] = []
  private parts: Buffer[] = []
  private length = 0
  private truncated = false

  get pending(): boolean {
    return this.parts.length > 0 || this.truncated
  }

  feed(header: OggPageHeader, body: Buffer): void {
    let offset = 0
    for (const lace of header.segments) {
      const take = Math.min(lace, PACKET_CAP - this.length)
      if (take > 0) {
        this.parts.push(body.subarray(offset, offset + take))
        this.length += take
      }
      if (take < lace) this.truncated = true
      offset += lace
      if (lace < 255) {
        this.packets.push({ data: Buffer.concat(this.parts), truncated: this.truncated })
        this.parts = []
        this.length = 0
        this.truncated = false
      }
    }
  }
}

interface Identification {
  sampleRate: number
  channels: number
  bitsPerSample: number | null
  /** Opus : échantillons à retirer au début (48 kHz). */
  preSkip: number
  /** Vorbis : débit nominal (bit/s), 0 si inconnu. */
  nominalBitrate: number
}

function identification(kind: 'opus' | 'vorbis' | 'flac', packet: Buffer): Identification {
  if (kind === 'opus') {
    if (packet.length < 19) throw unreadableAudio('Truncated Opus identification header.')
    // Version : seule la version majeure 0 est définie (RFC 7845 § 5.1).
    if (packet[8]! >> 4 !== 0) throw unsupportedAudio(`Unsupported Opus version ${packet[8]}.`)
    // Opus se décode toujours à 48 kHz ; la fréquence d'origine n'est qu'une indication.
    return { sampleRate: 48_000, channels: packet[9]!, bitsPerSample: null, preSkip: packet.readUInt16LE(10), nominalBitrate: 0 }
  }
  if (kind === 'vorbis') {
    if (packet.length < 30 || packet.readUInt32LE(7) !== 0) throw unreadableAudio('Invalid Vorbis identification header.')
    return { sampleRate: packet.readUInt32LE(12), channels: packet[11]!, bitsPerSample: null, preSkip: 0, nominalBitrate: Math.max(0, packet.readInt32LE(20)) }
  }
  // FLAC dans Ogg : `\x7FFLAC`, version 1.x, nombre de paquets d'en-tête, `fLaC`, puis le bloc STREAMINFO.
  const info = packet.length >= 51 && packet[5] === 1 && packet.toString('latin1', 9, 13) === 'fLaC' && (packet[13]! & 0x7F) === 0
    ? parseStreamInfo(packet.subarray(17, 51))
    : null
  if (!info) throw unreadableAudio('Invalid FLAC identification header in Ogg.')
  return { sampleRate: info.sampleRate, channels: info.channels, bitsPerSample: info.bitsPerSample, preSkip: 0, nominalBitrate: 0 }
}

/** Début des commentaires dans le paquet qui les porte, ou null s'il n'en est pas un. */
export function commentOffset(kind: 'opus' | 'vorbis' | 'flac', packet: Buffer): number | null {
  if (kind === 'opus') return packet.toString('latin1', 0, 8) === 'OpusTags' ? 8 : null
  if (kind === 'vorbis') return packet.toString('latin1', 0, 7) === '\x03vorbis' ? 7 : null
  // FLAC dans Ogg : le premier paquet après l'identification est un bloc VORBIS_COMMENT (en-tête de 4 octets).
  return packet.length >= 4 && (packet[0]! & 0x7F) === 4 ? 4 : null
}

/** Dernière position de granule du flux en fin de fichier, et numéro du flux de la toute dernière page. */
export async function lastGranule(source: ByteSource, serial: number): Promise<{ granule: bigint | null, lastSerial: number | null }> {
  const start = Math.max(0, source.size - TAIL)
  const tail = await source.read(start, source.size - start)
  let lastSerial: number | null = null
  for (let at = tail.lastIndexOf('OggS'); at >= 0; at = at > 0 ? tail.lastIndexOf('OggS', at - 1) : -1) {
    const header = oggPageHeader(tail, at)
    // Une signature trouvée au hasard dans des données n'a pas un CRC valide.
    if (!header || !validOggPage(tail, at, header)) continue
    lastSerial ??= header.serial
    if (header.serial === serial && header.granule >= 0n) return { granule: header.granule, lastSerial }
  }
  return { granule: null, lastSerial }
}

export async function analyzeOgg(source: ByteSource): Promise<AudioAnalysis> {
  // Pages de début de flux : elles ouvrent le fichier, une par flux multiplexé.
  const kinds = new Map<number, StreamKind>()
  let position = 0
  let chosen: { serial: number, kind: 'opus' | 'vorbis' | 'flac' } | null = null
  const assembler = new PacketAssembler()
  let pages = 0
  for (; position < source.size; pages++) {
    if (pages >= MAX_AUDIO_ELEMENTS) throw unreadableAudio('Too many Ogg streams.')
    const page = await readPage(source, position)
    if (!(page.header.flags & 0x02)) break
    const kind = streamKind(page.body)
    if (kind === 'theora') throw retypedAudio('video/ogg', 'Ogg file with a Theora video stream.')
    kinds.set(page.header.serial, kind)
    if (!chosen && (kind === 'opus' || kind === 'vorbis' || kind === 'flac')) {
      chosen = { serial: page.header.serial, kind }
      assembler.feed(page.header, page.body)
    }
    position = page.end
  }
  if (!chosen) {
    if ([...kinds.values()].some(kind => kind === 'other')) throw unsupportedAudio('Ogg stream type not accepted (only Opus, Vorbis and FLAC).')
    throw unreadableAudio('No audio stream in the Ogg file.')
  }

  // Paquets d'en-tête suivants du flux choisi : identification puis commentaires.
  const scanEnd = Math.min(source.size, position + HEADER_SCAN)
  while (assembler.packets.length < 2 && position < scanEnd) {
    if (++pages > MAX_AUDIO_ELEMENTS) break
    const page = await readPage(source, position)
    // Nouveau groupe de flux (Ogg chaîné) avant la fin des en-têtes : en-têtes incomplets.
    if (page.header.flags & 0x02) break
    if (page.header.serial === chosen.serial) assembler.feed(page.header, page.body)
    position = page.end
  }

  const id = identification(chosen.kind, assembler.packets[0]?.data ?? Buffer.alloc(0))
  if (id.channels < 1 || id.sampleRate < 1) throw unreadableAudio('Invalid Ogg audio parameters.')
  let hasTags = false
  let hasPicture = false
  const commentPacket = assembler.packets[1]
  if (commentPacket) {
    const offset = commentOffset(chosen.kind, commentPacket.data)
    if (offset === null) throw unreadableAudio('Missing comment header in the Ogg stream.')
    const comments = readVorbisComments(commentPacket.data, offset, !commentPacket.truncated)
    if (!comments) throw unreadableAudio('Invalid comment header in the Ogg stream.')
    hasTags = comments.count > 0 || comments.truncated
    hasPicture = comments.hasPicture
  }
  else if (assembler.pending) {
    // Paquet de commentaires plus long que la zone parcourue : une pochette, au moins.
    hasTags = true
  }

  const { granule, lastSerial } = await lastGranule(source, chosen.serial)
  // Ogg chaîné (plusieurs groupes de flux à la suite : enregistrements de radio) : durée inconnue.
  const chained = lastSerial !== null && !kinds.has(lastSerial)
  let duration: number | null = null
  if (granule !== null && !chained) {
    const samples = Number(granule) - (chosen.kind === 'opus' ? id.preSkip : 0)
    duration = samples > 0 ? samples / id.sampleRate : null
  }
  return {
    container: 'ogg',
    audioCodec: chosen.kind,
    codecs: chosen.kind,
    sampleRate: id.sampleRate,
    channels: id.channels,
    bitsPerSample: id.bitsPerSample,
    duration,
    durationEstimated: false,
    hasPicture,
    hasTags,
  }
}
