import { MAX_AUDIO_ELEMENTS } from './analysis'

/**
 * Structure des commentaires Vorbis (Vorbis I § 5, reprise par Opus — RFC 7845 § 5.2 — et par le bloc
 * `VORBIS_COMMENT` du FLAC) : chaîne de l'encodeur, puis des champs « NOM=valeur », tous précédés de leur
 * longueur sur 32 bits petit-boutiste. Pure, testée.
 */
export interface VorbisComments {
  /** Champs lus (la chaîne de l'encodeur n'en est pas un). */
  count: number
  /** Pochette en base 64 (`METADATA_BLOCK_PICTURE`) parmi les champs lus. */
  hasPicture: boolean
  /** Tampon coupé avant la fin des champs annoncés (paquet lu en partie : grosse pochette). */
  truncated: boolean
}

const PICTURE_FIELD = 'METADATA_BLOCK_PICTURE='

/**
 * Commentaires à `offset` d'un tampon, éventuellement coupé (lecture bornée) : null si la structure est
 * incohérente là où elle est entière (longueur qui dépasse un tampon complet).
 */
export function readVorbisComments(buffer: Buffer, offset: number, complete: boolean): VorbisComments | null {
  const result: VorbisComments = { count: 0, hasPicture: false, truncated: false }
  if (offset + 8 > buffer.length) return complete ? null : { ...result, truncated: true }
  const vendor = buffer.readUInt32LE(offset)
  let position = offset + 4 + vendor
  if (position + 4 > buffer.length) return complete ? null : { ...result, truncated: true }
  const declared = buffer.readUInt32LE(position)
  position += 4
  for (let i = 0; i < declared; i++) {
    if (i >= MAX_AUDIO_ELEMENTS) return { ...result, truncated: true }
    if (position + 4 > buffer.length) return complete ? null : { ...result, truncated: true }
    const length = buffer.readUInt32LE(position)
    position += 4
    result.count++
    const name = buffer.toString('latin1', position, Math.min(buffer.length, position + PICTURE_FIELD.length))
    if (name.toUpperCase() === PICTURE_FIELD) result.hasPicture = true
    if (position + length > buffer.length) return complete ? null : { ...result, truncated: true }
    position += length
  }
  return result
}
