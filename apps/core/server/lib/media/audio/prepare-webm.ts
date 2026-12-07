import { EBML_ID, type EbmlContext, type EbmlElement, elements, readBody, readElement, text, unsigned } from '../video/ebml'
import { type PreparationPiece, PreparationSkip } from '../video/prepare'
import { type ByteSource, VideoProbeError } from '../video/source'
import { betterCover, type EmbeddedPicture, FRONT_COVER, MAX_COVER_SIZE } from './picture'
import type { AudioRewrite } from './rewrite'
import { readRange } from './rewrite'

/**
 * WebM audio (§ 7.3) : **réécriture à taille égale**. `Tags`, `Attachments` (la meilleure image jointe devient la
 * pochette), leurs entrées du `SeekHead` et la date `DateUTC` de `Info` sont remplacés par des éléments `Void` de
 * même taille ; un CRC-32 du parent touché aussi. Aucune position de `SeekHead` ni de `Cues` ne bouge. `MuxingApp`
 * et `WritingApp` sont gardés (règle de D2). Pure, testée.
 */

/** En-têtes parcourus au plus avant les données (comme le lecteur). */
const MAX_HEADER_SCAN = 16 * 1024 * 1024

/** Élément `Void` de `length` octets au total (identifiant, taille, contenu nul). */
export function voidElement(length: number): Buffer {
  if (length < 2) throw new PreparationSkip('EBML element too small to blank')
  const element = Buffer.alloc(length)
  element[0] = EBML_ID.Void
  if (length - 2 <= 126) element[1] = 0x80 | (length - 2)
  else {
    // Taille sur 8 octets (0x01 puis 7 octets).
    element[1] = 0x01
    element.writeUIntBE(length - 9, 3, 6)
  }
  return element
}

/** Meilleure image jointe (type MIME `image/*`, 16 Mio au plus) ; un nom `cover…` vaut couverture avant. */
async function attachmentCover(context: EbmlContext, attachments: EbmlElement): Promise<EmbeddedPicture | null> {
  let cover: EmbeddedPicture | null = null
  for await (const file of elements(context, attachments.body, attachments.end!)) {
    if (file.id !== EBML_ID.AttachedFile || file.end === null) continue
    let name = ''
    let mimeType = ''
    let data: EbmlElement | null = null
    for await (const field of elements(context, file.body, file.end)) {
      if (field.id === EBML_ID.FileName) name = text(await readBody(context, field))
      else if (field.id === EBML_ID.FileMimeType) mimeType = text(await readBody(context, field))
      else if (field.id === EBML_ID.FileData) data = field
    }
    if (!mimeType.startsWith('image/') || !data || data.end === null || data.end - data.body > MAX_COVER_SIZE) continue
    const bytes = await readRange(context.source, data.body, data.end - data.body)
    cover = betterCover(cover, { type: /^cover/i.test(name) ? FRONT_COVER : null, data: bytes })
  }
  return cover
}

/** Élément à `offset`, ou null s'il est illisible (position d'un `SeekHead` erronée). */
async function elementAt(context: EbmlContext, offset: number, limit: number): Promise<EbmlElement | null> {
  try {
    return await readElement(context, offset, limit)
  }
  catch (error) {
    if (error instanceof VideoProbeError) return null
    throw error
  }
}

export async function planWebm(source: ByteSource): Promise<AudioRewrite | null> {
  const context: EbmlContext = { source, elements: 0 }
  const header = await readElement(context, 0, source.size)
  if (!header || header.id !== EBML_ID.EBML || header.end === null) throw new PreparationSkip('missing EBML header')
  let segment: EbmlElement | null = null
  for await (const element of elements(context, header.end, source.size)) {
    if (element.id === EBML_ID.Segment) {
      segment = element
      break
    }
  }
  if (!segment) throw new PreparationSkip('missing WebM segment')
  const segmentEnd = segment.end ?? source.size
  const scanLimit = Math.min(segmentEnd, segment.body + MAX_HEADER_SCAN)

  const blanks = new Map<number, EbmlElement>()
  const removed = new Set<string>()
  let cover: EmbeddedPicture | null = null
  const blank = async (element: EbmlElement, name: string) => {
    if (element.end === null || blanks.has(element.start)) return
    blanks.set(element.start, element)
    removed.add(name)
    if (element.id === EBML_ID.Attachments) cover = betterCover(cover, await attachmentCover(context, element))
  }
  const names: Readonly<Record<number, string>> = { [EBML_ID.Tags]: 'Tags', [EBML_ID.Attachments]: 'Attachments' }

  for await (const element of elements(context, segment.body, segmentEnd)) {
    if (element.id === EBML_ID.Cluster || element.body > scanLimit || element.end === null) break
    if (names[element.id]) await blank(element, names[element.id]!)
    else if (element.id === EBML_ID.SeekHead) {
      let crc: EbmlElement | null = null
      let changed = false
      for await (const seek of elements(context, element.body, element.end)) {
        if (seek.id === EBML_ID.CRC32) crc = seek
        if (seek.id !== EBML_ID.Seek || seek.end === null) continue
        let id = 0
        let position: number | null = null
        for await (const field of elements(context, seek.body, seek.end)) {
          if (field.id === EBML_ID.SeekID) id = unsigned(await readBody(context, field))
          else if (field.id === EBML_ID.SeekPosition) position = unsigned(await readBody(context, field))
        }
        if (!names[id]) continue
        await blank(seek, 'Seek')
        changed = true
        // Élément annoncé plus loin (souvent après les données).
        const target = position === null ? null : await elementAt(context, segment.body + position, segmentEnd)
        if (target?.id === id) await blank(target, names[id]!)
      }
      if (changed && crc) await blank(crc, 'CRC-32')
    }
    else if (element.id === EBML_ID.Info) {
      let crc: EbmlElement | null = null
      let date: EbmlElement | null = null
      for await (const field of elements(context, element.body, element.end)) {
        if (field.id === EBML_ID.CRC32) crc = field
        else if (field.id === EBML_ID.DateUTC) date = field
      }
      if (date) {
        await blank(date, 'DateUTC')
        if (crc) await blank(crc, 'CRC-32')
      }
    }
  }
  if (blanks.size === 0) return null

  const pieces: PreparationPiece[] = []
  let cursor = 0
  for (const element of [...blanks.values()].sort((a, b) => a.start - b.start)) {
    if (element.start < cursor) continue
    if (element.start > cursor) pieces.push({ start: cursor, end: element.start })
    pieces.push(voidElement(element.end! - element.start))
    cursor = element.end!
  }
  if (cursor < source.size) pieces.push({ start: cursor, end: source.size })
  return { pieces, size: source.size, removed: [...removed], cover, operations: ['metadata'] }
}
