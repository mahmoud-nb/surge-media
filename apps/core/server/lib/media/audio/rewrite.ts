import type { AudioPreparation } from '#shared/utils/audio'
import { type PreparationPiece, PreparationSkip } from '../video/prepare'
import { type ByteSource, MAX_READ_LENGTH } from '../video/source'
import { MAX_AUDIO_ELEMENTS } from './analysis'
import { keepVorbisField } from './keep'
import { betterCover, type EmbeddedPicture, vorbisPicture } from './picture'

/**
 * Préparation d'un son (§ 7.3) : plan de la sortie de chaque format (prepare-*.ts), même mécanisme que la vidéo
 * (D2) : morceaux de sortie = plages du fichier reçu (son copié tel quel) et octets réécrits en mémoire. Taille
 * connue d'avance, aucun passage de plus sur le fichier.
 */

export interface AudioRewrite {
  pieces: PreparationPiece[]
  size: number
  /** Ce qui est retiré (journal, tests) ; `padding` seul ne justifie jamais une réécriture. */
  removed: string[]
  /** Meilleure image intégrée, retirée du fichier (image d'affiche si elle passe la chaîne des images). */
  cover: EmbeddedPicture | null
  operations: AudioPreparation[]
  /** M4A : positions des blocs d'échantillons avant / après (vérification). */
  chunks?: { from: number, to: number }[]
}

/** Métadonnées lues en mémoire au plus (balises, commentaires et pochette compris). */
export const MAX_TAG_BYTES = 32 * 1024 * 1024

export function piecesSize(pieces: readonly PreparationPiece[]): number {
  return pieces.reduce((total, piece) => total + (Buffer.isBuffer(piece) ? piece.length : piece.end - piece.start), 0)
}

/** Lit [start, start + length) par lectures bornées ; refuse (fichier gardé tel quel) au-delà de `MAX_TAG_BYTES`. */
export async function readRange(source: ByteSource, start: number, length: number): Promise<Buffer> {
  if (length > MAX_TAG_BYTES) throw new PreparationSkip('metadata larger than 32 MiB')
  const parts: Buffer[] = []
  for (let offset = 0; offset < length; offset += MAX_READ_LENGTH) {
    const part = await source.read(start + offset, Math.min(MAX_READ_LENGTH, length - offset))
    if (part.length === 0) break
    parts.push(part)
  }
  const buffer = Buffer.concat(parts)
  if (buffer.length !== length) throw new PreparationSkip('truncated metadata')
  return buffer
}

/** Champ de bourrage des commentaires Vorbis (Ogg Vorbis et Ogg FLAC réécrits à taille égale) : `PADDING=` et des espaces. */
export const PADDING_FIELD = 'PADDING='
/** Plus petit champ de bourrage : longueur (4 octets) et `PADDING=`. */
export const MIN_PADDING_FIELD = 4 + PADDING_FIELD.length

export interface CommentsRewrite {
  vendor: Buffer
  /** Champs conservés (« NOM=valeur », octets d'origine). */
  fields: Buffer[]
  removed: string[]
  cover: EmbeddedPicture | null
  /** Fin de la liste dans le tampon (données binaires éventuelles après elle : Opus). */
  end: number
}

/** Commentaires Vorbis à `offset` filtrés par la liste de conservation ; null si la structure est incohérente. */
export function filterVorbisComments(buffer: Buffer, offset: number): CommentsRewrite | null {
  if (offset + 8 > buffer.length) return null
  const vendorLength = buffer.readUInt32LE(offset)
  let position = offset + 4 + vendorLength
  if (position + 4 > buffer.length) return null
  const vendor = buffer.subarray(offset + 4, position)
  const count = buffer.readUInt32LE(position)
  position += 4
  if (count > MAX_AUDIO_ELEMENTS) return null
  const fields: Buffer[] = []
  const removed = new Set<string>()
  let cover: EmbeddedPicture | null = null
  for (let i = 0; i < count; i++) {
    if (position + 4 > buffer.length) return null
    const length = buffer.readUInt32LE(position)
    position += 4
    if (position + length > buffer.length) return null
    const field = buffer.subarray(position, position + length)
    position += length
    const equals = field.indexOf(0x3D)
    const name = equals > 0 ? field.toString('latin1', 0, equals).toUpperCase() : ''
    if (name === 'METADATA_BLOCK_PICTURE') {
      cover = betterCover(cover, vorbisPicture(field.toString('latin1', equals + 1)))
      removed.add(name)
    }
    else if (name === 'PADDING' && field.subarray(equals + 1).every(byte => byte === 0x20)) removed.add('padding')
    else if (name && keepVorbisField(name)) fields.push(field)
    else removed.add(name || 'data')
  }
  return { vendor, fields, removed: [...removed], cover, end: position }
}

const u32le = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(value)
  return buffer
}

/** Liste de commentaires sérialisée (chaîne de l'encodeur, nombre, champs). */
export function serializeComments(vendor: Buffer, fields: readonly Buffer[]): Buffer {
  return Buffer.concat([u32le(vendor.length), vendor, u32le(fields.length), ...fields.flatMap(field => [u32le(field.length), field])])
}

/**
 * Liste réécrite qui occupe exactement `length` octets : champ de bourrage ajouté si la place libérée le permet,
 * sinon null (moins de `MIN_PADDING_FIELD` octets libérés : fichier gardé tel quel).
 */
export function paddedComments(vendor: Buffer, fields: readonly Buffer[], length: number): Buffer | null {
  const plain = serializeComments(vendor, fields)
  if (plain.length === length) return plain
  const free = length - plain.length
  if (free < MIN_PADDING_FIELD) return null
  const padding = Buffer.concat([Buffer.from(PADDING_FIELD, 'latin1'), Buffer.alloc(free - MIN_PADDING_FIELD, 0x20)])
  return serializeComments(vendor, [...fields, padding])
}
