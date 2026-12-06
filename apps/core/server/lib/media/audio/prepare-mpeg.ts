import { PreparationSkip } from '../video/prepare'
import type { ByteSource } from '../video/source'
import { onlyPadding, rewriteId3 } from './id3-rewrite'
import { mpegLayout } from './mpeg'
import { type AudioRewrite, MAX_TAG_BYTES, piecesSize, readRange } from './rewrite'

/**
 * MP3 (§ 7.3) : une balise ID3v2.4 réduite aux trames conservées (ou rien), puis le son, de la première trame
 * valide à la fin du son. Balises de fin (ID3v1, APEv2, Lyrics3) et octets parasites avant la première trame
 * retirés ; l'en-tête Xing / LAME, dans la première trame, est gardé. Fichier raccourci. Pure, testée.
 */
export async function planMpeg(source: ByteSource): Promise<AudioRewrite | null> {
  const layout = await mpegLayout(source)
  if (layout.leading.end > MAX_TAG_BYTES) throw new PreparationSkip('ID3 tags larger than 32 MiB')
  const tags: Buffer[] = []
  for (const range of layout.leading.ranges) tags.push(await readRange(source, range.start, range.end - range.start))
  const id3 = rewriteId3(tags)
  const removed = [...id3.removed, ...layout.trailing]
  if (onlyPadding(removed) && !id3.cover) return null
  if (layout.audioStart > layout.leading.end) removed.push('data')
  const pieces = [...(id3.tag ? [id3.tag] : []), { start: layout.audioStart, end: layout.audioEnd }]
  return { pieces, size: piecesSize(pieces), removed, cover: id3.cover, operations: ['metadata'] }
}
