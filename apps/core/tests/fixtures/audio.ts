import { oggCrc } from '../../server/lib/media/audio/ogg'

/**
 * Petits fichiers audio fabriqués pour les tests (quelques Kio), sans ffmpeg : MP3 (ID3, Xing), FLAC, Ogg
 * (Opus, Vorbis), WAV, M4A et WebM. Partagés par audio.test.ts (A1-1) et audio-prepare.test.ts (A1-2).
 */

// ─── Octets ──────────────────────────────────────────────────────────────────

export const u8 = (...values: number[]) => Buffer.from(values)
export const u16 = (value: number) => {
  const buffer = Buffer.alloc(2)
  buffer.writeUInt16BE(value)
  return buffer
}
export const u32 = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32BE(value >>> 0)
  return buffer
}
export const u16le = (value: number) => {
  const buffer = Buffer.alloc(2)
  buffer.writeUInt16LE(value)
  return buffer
}
export const u32le = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(value >>> 0)
  return buffer
}
export const text = (value: string) => Buffer.from(value, 'latin1')
export const syncsafe = (value: number) => u8((value >> 21) & 0x7F, (value >> 14) & 0x7F, (value >> 7) & 0x7F, value & 0x7F)

// ─── MP3 ─────────────────────────────────────────────────────────────────────

/** Trame MPEG-1 couche III, 128 kbit/s, 44,1 kHz : 417 octets. */
export function mp3Frame({ mono = false, layer = 3 } = {}): Buffer {
  const frame = Buffer.alloc(417)
  const layerBits = 4 - layer
  frame.set([0xFF, 0xE0 | (3 << 3) | (layerBits << 1) | 1, layer === 3 ? 0x90 : layer === 2 ? 0x80 : 0x40, mono ? 0xC0 : 0x00])
  return frame
}
/** Première trame portant un en-tête Xing (stéréo MPEG-1 : 32 octets d'informations annexes). */
export function xingFrame(frames: number, tag = 'Xing'): Buffer {
  const frame = mp3Frame()
  frame.write(tag, 36, 'latin1')
  frame.writeUInt32BE(0x03, 40)
  frame.writeUInt32BE(frames, 44)
  frame.writeUInt32BE(frames * 417, 48)
  return frame
}
export const frames = (count: number, options: { mono?: boolean, layer?: number } = {}) => Buffer.concat(Array.from({ length: count }, () => mp3Frame(options)))

export function id3Frame(id: string, data: Buffer): Buffer {
  return Buffer.concat([text(id), u32(data.length), u16(0), data])
}
/** Balise ID3v2.3 avec ses trames, puis `padding` octets nuls. */
export function id3(framesData: Buffer[], padding = 0): Buffer {
  const body = Buffer.concat([...framesData, Buffer.alloc(padding)])
  return Buffer.concat([text('ID3'), u8(3, 0, 0), syncsafe(body.length), body])
}
export const title = id3Frame('TIT2', Buffer.concat([u8(3), text('Episode 1')]))
export const cover = (size = 64) => id3Frame('APIC', Buffer.concat([u8(0), text('image/jpeg\0'), u8(3), text('\0'), Buffer.alloc(size, 0xAB)]))
export const id3v1 = () => Buffer.concat([text('TAG'), Buffer.alloc(125)])

// ─── FLAC ────────────────────────────────────────────────────────────────────

export function streamInfo({ sampleRate = 44_100, channels = 2, bits = 16, samples = 88_200 } = {}): Buffer {
  const body = Buffer.alloc(34)
  body.writeUInt16BE(4096, 0)
  body.writeUInt16BE(4096, 2)
  body[10] = sampleRate >> 12
  body[11] = (sampleRate >> 4) & 0xFF
  body[12] = ((sampleRate & 0x0F) << 4) | ((channels - 1) << 1) | ((bits - 1) >> 4)
  body[13] = (((bits - 1) & 0x0F) << 4) | Math.floor(samples / 2 ** 32)
  body.writeUInt32BE(samples % 2 ** 32, 14)
  return body
}
export const block = (type: number, body: Buffer, last = false) => Buffer.concat([u8((last ? 0x80 : 0) | type), u8((body.length >> 16) & 0xFF, (body.length >> 8) & 0xFF, body.length & 0xFF), body])
export function vorbisComments(fields: string[], vendor = 'reference libFLAC 1.4.3'): Buffer {
  return Buffer.concat([u32le(vendor.length), text(vendor), u32le(fields.length), ...fields.flatMap(field => [u32le(Buffer.byteLength(field, 'latin1')), text(field)])])
}
export function flac({ info = streamInfo(), blocks = [] as Buffer[], audio = u8(0xFF, 0xF8, 0x69, 0x08, 0, 0, 0, 0) } = {}): Buffer {
  const all = [block(0, info, blocks.length === 0), ...blocks.map((body, index) => index === blocks.length - 1 ? Buffer.concat([u8(body[0]! | 0x80), body.subarray(1)]) : body)]
  return Buffer.concat([text('fLaC'), ...all, audio])
}

// ─── Ogg ─────────────────────────────────────────────────────────────────────

export function oggPage(packets: Buffer[], { serial = 1, sequence = 0, granule = 0n, bos = false, eos = false, continued = false, open = false } = {}): Buffer {
  const lacing: number[] = []
  packets.forEach((packet, index) => {
    for (let left = packet.length; ; left -= 255) {
      if (left >= 255) {
        lacing.push(255)
        // Paquet qui continue sur la page suivante : pas de segment final.
        if (left === 255 && open && index === packets.length - 1) break
        continue
      }
      if (!(open && index === packets.length - 1)) lacing.push(left)
      break
    }
  })
  const header = Buffer.alloc(27)
  header.write('OggS', 0, 'latin1')
  header[5] = (continued ? 1 : 0) | (bos ? 2 : 0) | (eos ? 4 : 0)
  header.writeBigInt64LE(granule, 6)
  header.writeUInt32LE(serial, 14)
  header.writeUInt32LE(sequence, 18)
  header[26] = lacing.length
  const page = Buffer.concat([header, Buffer.from(lacing), ...packets])
  page.writeUInt32LE(oggCrc(page), 22)
  return page
}
export const opusHead = (channels = 2, preSkip = 312) => Buffer.concat([text('OpusHead'), u8(1, channels), u16le(preSkip), u32le(44_100), u16le(0), u8(0)])
export const opusTags = (fields: string[] = ['TITLE=Episode']) => Buffer.concat([text('OpusTags'), vorbisComments(fields, 'libopus 1.5')])
export const vorbisId = (channels = 1, rate = 22_050) => Buffer.concat([u8(1), text('vorbis'), u32le(0), u8(channels), u32le(rate), u32le(0), u32le(64_000), u32le(0), u8(0xB8, 1)])
export const vorbisComment = (fields: string[] = []) => Buffer.concat([u8(3), text('vorbis'), vorbisComments(fields, 'Xiph.Org libVorbis'), u8(1)])
export const vorbisSetup = () => Buffer.concat([u8(5), text('vorbis'), Buffer.alloc(40, 1)])
export const theoraId = () => Buffer.concat([u8(0x80), text('theora'), u8(3, 2, 1), Buffer.alloc(33)])

export function opusFile({ seconds = 3, tags = opusTags(), serial = 7, extraPages = [] as Buffer[] } = {}): Buffer {
  return Buffer.concat([
    oggPage([opusHead()], { serial, bos: true }),
    oggPage([tags], { serial, sequence: 1 }),
    oggPage([Buffer.alloc(200, 3)], { serial, sequence: 2, granule: BigInt(seconds * 48_000 + 312), eos: true }),
    ...extraPages,
  ])
}

// ─── WAV ─────────────────────────────────────────────────────────────────────

export const chunk = (id: string, body: Buffer) => Buffer.concat([text(id), u32le(body.length), body, body.length & 1 ? u8(0) : Buffer.alloc(0)])
export const pcmFormat = ({ tag = 1, channels = 2, rate = 44_100, bits = 16 } = {}) => Buffer.concat([u16le(tag), u16le(channels), u32le(rate), u32le(rate * channels * bits / 8), u16le(channels * bits / 8), u16le(bits)])
export function wav(chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks)
  return Buffer.concat([text('RIFF'), u32le(4 + body.length), text('WAVE'), body])
}

// ─── ISO BMFF (M4A) ──────────────────────────────────────────────────────────

export function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(8 + body.length), text(type), body])
}
export const fullBox = (type: string, version: number, flags: number, ...parts: Buffer[]) => box(type, u8(version, (flags >> 16) & 0xFF, (flags >> 8) & 0xFF, flags & 0xFF), ...parts)
export const ftyp = (major: string, ...compatible: string[]) => box('ftyp', text(major), u32(0), ...compatible.map(text))
export const tkhd = (enabled = true) => fullBox('tkhd', 0, enabled ? 3 : 0, u32(0), u32(0), u32(1), u32(0), u32(0), Buffer.alloc(8), u16(0), u16(0), u16(0x0100), u16(0), Buffer.alloc(36), u32(0), u32(0))
export const mdhd = (timescale: number, duration: number) => fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55C4), u16(0))
export const hdlr = (handler: string) => fullBox('hdlr', 0, 0, u32(0), text(handler), Buffer.alloc(12), text('handler\0'))
export const audioEntry = (fourcc: string, ...children: Buffer[]) => box(fourcc, Buffer.alloc(6), u16(1), u16(0), u16(0), u32(0), u16(2), u16(16), u16(0), u16(0), u32(48_000 * 65536), ...children)
export const esds = () => fullBox('esds', 0, 0, u8(0x03, 25, 0x00, 0x01, 0x00, 0x04, 17, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x05, 2, 0x11, 0x90, 0x06, 1, 0x02))
export const videoEntry = () => box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(640), u16(360), u32(0x00480000), u32(0x00480000), u32(0), u16(1), Buffer.alloc(32), u16(0x18), u16(0xFFFF))
export const trak = (handler: string, entry: Buffer, duration = 144_000) => box('trak', tkhd(), box('mdia', mdhd(48_000, duration), hdlr(handler), box('minf', box('stbl', fullBox('stsd', 0, 0, u32(1), entry)))))
export const aac = () => trak('soun', audioEntry('mp4a', esds()))
export const itunes = (...items: Buffer[]) => box('udta', fullBox('meta', 0, 0, hdlr('mdir'), box('ilst', ...items)))
export function m4a({ brand = ['M4A ', 'M4A ', 'mp42', 'isom'], tracks = [aac()], extra = [] as Buffer[] } = {}): Buffer {
  const [major, ...compatible] = brand
  return Buffer.concat([ftyp(major!, ...compatible), box('moov', fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(3000), Buffer.alloc(80)), ...tracks, ...extra), box('mdat', Buffer.alloc(2048, 5))])
}

// ─── WebM ────────────────────────────────────────────────────────────────────

export function idBytes(id: number): Buffer {
  const bytes: number[] = []
  for (let value = id; value > 0; value = Math.floor(value / 256)) bytes.unshift(value & 0xFF)
  return Buffer.from(bytes)
}
export const sizeBytes = (size: number) => size < 0x7F ? u8(0x80 | size) : u8(0x40 | (size >> 8), size & 0xFF)
export const el = (id: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([idBytes(id), sizeBytes(body.length), body])
}
export const uintEl = (id: number, value: number) => el(id, value < 256 ? u8(value) : u16(value))
export const strEl = (id: number, value: string) => el(id, text(value))
export const floatEl = (id: number, value: number) => {
  const buffer = Buffer.alloc(8)
  buffer.writeDoubleBE(value)
  return el(id, buffer)
}
export const webmAudioTrack = () => el(0xAE, uintEl(0xD7, 1), uintEl(0x83, 2), strEl(0x86, 'A_OPUS'), el(0xE1, floatEl(0xB5, 48_000), uintEl(0x9F, 2)))
export const webmVideoTrack = () => el(0xAE, uintEl(0xD7, 2), uintEl(0x83, 1), strEl(0x86, 'V_VP8'), el(0xE0, uintEl(0xB0, 320), uintEl(0xBA, 240)))
export function webm(tracks = [webmAudioTrack()], extra: Buffer[] = []): Buffer {
  const header = el(0x1A45DFA3, uintEl(0x4286, 1), strEl(0x4282, 'webm'), uintEl(0x4287, 4), uintEl(0x4285, 2))
  // TimecodeScale 1 000 000 ns (1 ms) : Duration 4200 = 4,2 s.
  const segment = Buffer.concat([el(0x1549A966, el(0x2AD7B1, u32(1_000_000)), floatEl(0x4489, 4200)), ...extra, el(0x1654AE6B, ...tracks), el(0x1F43B675, uintEl(0xE7, 0))])
  return Buffer.concat([header, el(0x18538067, segment)])
}
