import { type PreparationPiece, PreparationSkip } from '../video/prepare'
import type { ByteSource } from '../video/source'
import { MAX_AUDIO_ELEMENTS } from './analysis'
import { onlyPadding, rewriteId3 } from './id3-rewrite'
import type { EmbeddedPicture } from './picture'
import { type AudioRewrite, MAX_TAG_BYTES, piecesSize, readRange } from './rewrite'

/**
 * WAV (§ 7.3) : en-tête `RIFF` recalculé, puis les morceaux conservés dans leur ordre : `fmt `, `fact`, `data`,
 * `cue `, `smpl`, `inst` (repères et boucles des échantillonneurs). Tout le reste est retiré (`LIST`, `bext`,
 * `iXML`, `id3 `, `_PMX`…), bourrage compris (`JUNK`, `PAD `, `FLLR`). Un WAV écrit en flux (taille de `data`
 * nulle ou fausse) reçoit ses vraies tailles. Fichier raccourci. Pure, testée.
 */

const KEPT_CHUNKS: ReadonlySet<string> = new Set(['fmt ', 'fact', 'data', 'cue ', 'smpl', 'inst'])
const PADDING_CHUNKS: ReadonlySet<string> = new Set(['JUNK', 'junk', 'PAD ', 'FLLR', 'free'])
const MAX_RIFF_SIZE = 0xFFFFFFFF

const u32le = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(value)
  return buffer
}

export async function planWav(source: ByteSource): Promise<AudioRewrite | null> {
  const head = await source.read(0, 12)
  if (head.length < 12 || head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') throw new PreparationSkip('not a WAV file')
  const declared = head.readUInt32LE(4)
  const riffEnd = declared >= 4 && 8 + declared <= source.size ? 8 + declared : source.size
  const removed = new Set<string>()
  const chunks: PreparationPiece[] = []
  let cover: EmbeddedPicture | null = null
  let streamed = false
  let position = 12
  for (let count = 0; position + 8 <= riffEnd; count++) {
    if (count >= MAX_AUDIO_ELEMENTS) throw new PreparationSkip('too many WAV chunks')
    const chunk = await source.read(position, 8)
    const id = chunk.toString('latin1', 0, 4)
    const size = chunk.readUInt32LE(4)
    const body = position + 8
    if (id === 'data' && (size === 0 || size === 0xFFFFFFFF || body + size > source.size)) {
      // Écrit en flux : les données vont jusqu'à la fin du fichier ; vraie taille écrite.
      const length = source.size - body
      if (length > MAX_RIFF_SIZE) throw new PreparationSkip('WAV data larger than 4 GiB')
      chunks.push(Buffer.concat([Buffer.from('data', 'latin1'), u32le(length)]), { start: body, end: source.size })
      streamed = true
      break
    }
    if (body + size > riffEnd) {
      removed.add(`truncated ${id.trim() || 'chunk'}`)
      break
    }
    const end = Math.min(body + size + (size & 1), riffEnd)
    if (KEPT_CHUNKS.has(id)) chunks.push({ start: position, end })
    else if (PADDING_CHUNKS.has(id)) removed.add('padding')
    else {
      if ((id === 'id3 ' || id === 'ID3 ') && size <= MAX_TAG_BYTES) cover = rewriteId3([await readRange(source, body, size)]).cover
      removed.add(id.trim() || 'chunk')
    }
    position = end
  }
  // Octets après la fin annoncée du RIFF (balise ajoutée par un logiciel) : retirés.
  if (!streamed && riffEnd < source.size) removed.add('trailing data')
  if (onlyPadding([...removed]) && !cover) return null

  const bodySize = 4 + piecesSize(chunks)
  if (bodySize > MAX_RIFF_SIZE) throw new PreparationSkip('WAV larger than 4 GiB')
  const pieces = [Buffer.concat([Buffer.from('RIFF', 'latin1'), u32le(bodySize), Buffer.from('WAVE', 'latin1')]), ...chunks]
  return { pieces, size: piecesSize(pieces), removed: [...removed], cover, operations: ['metadata'] }
}
