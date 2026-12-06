import { type PreparationPiece, PreparationSkip } from '../video/prepare'
import type { ByteSource } from '../video/source'
import { MAX_AUDIO_ELEMENTS } from './analysis'
import { leadingId3 } from './id3'
import { onlyPadding, rewriteId3 } from './id3-rewrite'
import { betterCover, type EmbeddedPicture, flacPicture } from './picture'
import { type AudioRewrite, filterVorbisComments, piecesSize, readRange, serializeComments } from './rewrite'

/**
 * FLAC natif (§ 7.3) : `fLaC`, `STREAMINFO`, `SEEKTABLE`, `CUESHEET`, un `VORBIS_COMMENT` refait (champs
 * conservés, chaîne de l'encodeur gardée), puis les trames. `PICTURE` (la meilleure devient la pochette),
 * `APPLICATION`, `PADDING` et une balise ID3 en tête sont retirés. Les positions de `SEEKTABLE` comptent depuis
 * la première trame : elles ne changent pas. Fichier raccourci. Pure, testée.
 */

const BLOCK = { STREAMINFO: 0, PADDING: 1, APPLICATION: 2, SEEKTABLE: 3, VORBIS_COMMENT: 4, CUESHEET: 5, PICTURE: 6 } as const
/** Blocs copiés tels quels. */
const COPIED: ReadonlySet<number> = new Set([BLOCK.STREAMINFO, BLOCK.SEEKTABLE, BLOCK.CUESHEET])

type KeptBlock = { type: number, body: Buffer } | { type: number, start: number, end: number }

function blockHeader(type: number, length: number, last: boolean): Buffer {
  return Buffer.from([(last ? 0x80 : 0) | type, (length >> 16) & 0xFF, (length >> 8) & 0xFF, length & 0xFF])
}

export async function planFlac(source: ByteSource): Promise<AudioRewrite | null> {
  const leading = await leadingId3(source)
  const removed = new Set<string>()
  let cover: EmbeddedPicture | null = null
  if (leading.ranges.length) {
    const tags: Buffer[] = []
    for (const range of leading.ranges) tags.push(await readRange(source, range.start, range.end - range.start))
    cover = rewriteId3(tags).cover
    removed.add('ID3v2')
  }
  const start = leading.end
  if ((await source.read(start, 4)).toString('latin1') !== 'fLaC') throw new PreparationSkip('missing FLAC signature')

  const kept: KeptBlock[] = []
  let position = start + 4
  for (let blocks = 0; ; blocks++) {
    if (blocks >= MAX_AUDIO_ELEMENTS) throw new PreparationSkip('too many FLAC metadata blocks')
    const head = await source.read(position, 4)
    if (head.length < 4) throw new PreparationSkip('truncated FLAC metadata block')
    const last = (head[0]! & 0x80) !== 0
    const type = head[0]! & 0x7F
    const length = head.readUIntBE(1, 3)
    const body = position + 4
    if (body + length > source.size) throw new PreparationSkip('FLAC metadata block exceeds the file')
    if (COPIED.has(type)) kept.push({ type, start: body, end: body + length })
    else if (type === BLOCK.VORBIS_COMMENT) {
      const comments = filterVorbisComments(await readRange(source, body, length), 0)
      if (!comments) throw new PreparationSkip('invalid FLAC comment block')
      for (const entry of comments.removed) removed.add(entry)
      cover = betterCover(cover, comments.cover)
      kept.push({ type, body: serializeComments(comments.vendor, comments.fields) })
    }
    else if (type === BLOCK.PICTURE) {
      cover = betterCover(cover, flacPicture(await readRange(source, body, length)))
      removed.add('PICTURE')
    }
    else if (type === BLOCK.PADDING) removed.add('padding')
    else removed.add(type === BLOCK.APPLICATION ? 'APPLICATION' : `block ${type}`)
    position = body + length
    if (last) break
  }
  if (onlyPadding([...removed]) && !cover) return null

  const pieces: PreparationPiece[] = [Buffer.from('fLaC', 'latin1')]
  kept.forEach((block, index) => {
    const last = index === kept.length - 1
    if ('body' in block) pieces.push(blockHeader(block.type, block.body.length, last), block.body)
    else pieces.push(blockHeader(block.type, block.end - block.start, last), { start: block.start, end: block.end })
  })
  pieces.push({ start: position, end: source.size })
  return { pieces, size: piecesSize(pieces), removed: [...removed], cover, operations: ['metadata'] }
}
