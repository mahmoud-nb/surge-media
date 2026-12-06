import { type PreparationPiece, PreparationSkip } from '../video/prepare'
import type { ByteSource } from '../video/source'
import { MAX_AUDIO_ELEMENTS } from './analysis'
import { onlyPadding } from './id3-rewrite'
import { commentOffset, lastGranule, oggCrc, type OggPage, readPage, streamKind } from './ogg'
import { betterCover, type EmbeddedPicture, flacPicture } from './picture'
import { type AudioRewrite, filterVorbisComments, MAX_TAG_BYTES, paddedComments, serializeComments } from './rewrite'

/**
 * Ogg (§ 7.3) : **réécriture à taille égale**. Le paquet de commentaires est refait avec les champs conservés, puis
 * complété jusqu'à sa taille d'origine : Opus, bourrage binaire après la liste (RFC 7845 § 5.2) ; Vorbis et FLAC
 * dans Ogg, un dernier commentaire de bourrage (`PADDING=` et des espaces). Ogg FLAC : blocs `PICTURE` et
 * `APPLICATION` changés en blocs `PADDING` de même taille. Le découpage en pages ne change pas : seul le CRC des
 * pages d'en-tête touchées est recalculé, les pages audio sont copiées telles quelles. Un seul flux logique : un
 * Ogg multiplexé ou chaîné est gardé tel quel. Pure, testée.
 */

interface Span {
  page: number
  offset: number
  length: number
}

interface HeaderPacket {
  spans: Span[]
  length: number
}

interface ReadPage extends OggPage {
  offset: number
}

const FLAC_BLOCK = { PADDING: 1, APPLICATION: 2, PICTURE: 6 } as const

export async function planOgg(source: ByteSource): Promise<AudioRewrite | null> {
  const first = await readPage(source, 0)
  if (!(first.header.flags & 0x02)) throw new PreparationSkip('missing Ogg beginning-of-stream page')
  const kind = streamKind(first.body)
  if (kind !== 'opus' && kind !== 'vorbis' && kind !== 'flac') throw new PreparationSkip(`Ogg ${kind} stream`)
  const { serial } = first.header

  // Paquets d'en-tête du flux, avec leurs morceaux dans les pages (valeurs de laçage).
  const pages: ReadPage[] = [{ ...first, offset: 0 }]
  const packets: HeaderPacket[] = []
  let spans: Span[] = []
  let length = 0
  const feed = (index: number) => {
    let offset = 0
    for (const lace of pages[index]!.header.segments) {
      if (lace > 0) spans.push({ page: index, offset, length: lace })
      length += lace
      offset += lace
      if (lace < 255) {
        packets.push({ spans, length })
        spans = []
        length = 0
      }
    }
  }
  const assemble = (packet: HeaderPacket) => Buffer.concat(packet.spans.map(span => pages[span.page]!.body.subarray(span.offset, span.offset + span.length)))
  feed(0)

  // Opus et Vorbis : identification et commentaires ; FLAC : identification puis le nombre de paquets d'en-tête
  // qu'elle annonce (0 = inconnu : jusqu'au premier paquet audio, qui commence par 0xFF).
  let headers = kind === 'flac' ? null : 2
  let position = first.end
  let scanned = first.end
  for (;;) {
    if (headers === null && packets.length >= 1) {
      const id = assemble(packets[0]!)
      const announced = id.length >= 9 ? id.readUInt16BE(7) : 0
      headers = announced > 0 ? 1 + announced : null
    }
    if (headers !== null && packets.length >= headers) break
    if (headers === null && packets.length > 1 && assemble(packets.at(-1)!)[0] === 0xFF) {
      packets.pop()
      break
    }
    if (position >= source.size) throw new PreparationSkip('incomplete Ogg headers')
    if (pages.length >= MAX_AUDIO_ELEMENTS) throw new PreparationSkip('too many Ogg header pages')
    const page = await readPage(source, position)
    if (page.header.flags & 0x02 || page.header.serial !== serial) throw new PreparationSkip('multiplexed Ogg')
    scanned += page.end - position
    if (scanned > MAX_TAG_BYTES) throw new PreparationSkip('Ogg headers larger than 32 MiB')
    pages.push({ ...page, offset: position })
    feed(pages.length - 1)
    position = page.end
  }
  // Ogg chaîné (groupes de flux à la suite) : les en-têtes des groupes suivants ne sont pas lus.
  const { lastSerial } = await lastGranule(source, serial)
  if (lastSerial !== null && lastSerial !== serial) throw new PreparationSkip('chained Ogg')

  const commentPacket = packets[1]
  if (!commentPacket) throw new PreparationSkip('missing Ogg comment header')
  const data = assemble(commentPacket)
  const offset = commentOffset(kind, data)
  const comments = offset === null ? null : filterVorbisComments(data, offset)
  if (offset === null || !comments) throw new PreparationSkip('invalid Ogg comment header')
  const removed = new Set(comments.removed)
  let cover: EmbeddedPicture | null = comments.cover

  let rebuilt: Buffer | null
  if (kind === 'opus') {
    // Données binaires après la liste : à garder seulement si leur premier bit l'indique ; retirées (données privées).
    const extra = data.subarray(comments.end)
    if (extra.length > 0 && extra[0]! & 1) removed.add('private data')
    const list = serializeComments(comments.vendor, comments.fields)
    rebuilt = offset + list.length <= data.length ? Buffer.concat([data.subarray(0, offset), list, Buffer.alloc(data.length - offset - list.length)]) : null
  }
  else if (kind === 'vorbis') {
    // Bit de cadrage (un octet) après la liste.
    const list = paddedComments(comments.vendor, comments.fields, data.length - offset - 1)
    rebuilt = list && Buffer.concat([data.subarray(0, offset), list, Buffer.from([1])])
  }
  else {
    const list = paddedComments(comments.vendor, comments.fields, data.length - offset)
    rebuilt = list && Buffer.concat([data.subarray(0, offset), list])
  }

  const replacements = new Map<number, Buffer>()
  const commentsChanged = !onlyPadding([...removed]) || cover !== null
  if (kind === 'flac') {
    for (let index = 2; index < packets.length; index++) {
      const block = assemble(packets[index]!)
      const type = block[0]! & 0x7F
      if (block.length < 4) continue
      if (type === FLAC_BLOCK.PICTURE || type === FLAC_BLOCK.APPLICATION) {
        if (type === FLAC_BLOCK.PICTURE) cover = betterCover(cover, flacPicture(block.subarray(4)))
        removed.add(type === FLAC_BLOCK.PICTURE ? 'PICTURE' : 'APPLICATION')
        replacements.set(index, Buffer.concat([Buffer.from([(block[0]! & 0x80) | FLAC_BLOCK.PADDING]), block.subarray(1, 4), Buffer.alloc(block.length - 4)]))
      }
    }
  }
  if (onlyPadding([...removed]) && !cover) return null
  if (commentsChanged) {
    if (!rebuilt) throw new PreparationSkip('comment header too small to pad')
    replacements.set(1, rebuilt)
  }

  // Nouveaux octets placés aux mêmes positions dans les pages ; CRC des pages touchées recalculés.
  const bodies = new Map<number, Buffer>()
  for (const [index, bytes] of replacements) {
    let cursor = 0
    for (const span of packets[index]!.spans) {
      const body = bodies.get(span.page) ?? Buffer.from(pages[span.page]!.body)
      bytes.copy(body, span.offset, cursor, cursor + span.length)
      bodies.set(span.page, body)
      cursor += span.length
    }
  }
  const pieces: PreparationPiece[] = []
  let cursor = 0
  for (const index of [...bodies.keys()].sort((a, b) => a - b)) {
    const page = pages[index]!
    if (page.offset > cursor) pieces.push({ start: cursor, end: page.offset })
    const bytes = Buffer.concat([page.head, bodies.get(index)!])
    bytes.writeUInt32LE(0, 22)
    bytes.writeUInt32LE(oggCrc(bytes), 22)
    pieces.push(bytes)
    cursor = page.end
  }
  if (cursor < source.size) pieces.push({ start: cursor, end: source.size })
  return { pieces, size: source.size, removed: [...removed], cover, operations: ['metadata'] }
}
