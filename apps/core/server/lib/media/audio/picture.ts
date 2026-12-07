/**
 * Images intégrées à un son (§ 7.4) : bloc `PICTURE` du FLAC (aussi en base 64 dans le commentaire Vorbis
 * `METADATA_BLOCK_PICTURE`), trames ID3 `APIC` / `PIC`, pochette iTunes, pièce jointe WebM. La couverture avant
 * (type 3) est préférée, sinon la première image. Pures, testées.
 */

/** Pochette reprise au plus (au-delà : retirée du fichier, sans image d'affiche). */
export const MAX_COVER_SIZE = 16 * 1024 * 1024

/** Type d'image « couverture avant » (ID3 et FLAC). */
export const FRONT_COVER = 3

export interface EmbeddedPicture {
  /** Type d'image ID3 / FLAC (3 = couverture avant) ; null s'il n'est pas indiqué (MP4, WebM). */
  type: number | null
  data: Buffer
}

/** Garde la meilleure pochette : la couverture avant d'abord, sinon la première trouvée ; trop lourde : ignorée. */
export function betterCover(current: EmbeddedPicture | null, candidate: EmbeddedPicture | null): EmbeddedPicture | null {
  if (!candidate || candidate.data.length === 0 || candidate.data.length > MAX_COVER_SIZE) return current
  if (!current) return candidate
  return current.type !== FRONT_COVER && candidate.type === FRONT_COVER ? candidate : current
}

/** Bloc `PICTURE` du FLAC (contenu, sans l'en-tête de bloc) : type, type MIME, description, dimensions, données. */
export function flacPicture(body: Buffer): EmbeddedPicture | null {
  if (body.length < 32) return null
  const type = body.readUInt32BE(0)
  let offset = 4
  const mimeLength = body.readUInt32BE(offset)
  offset += 4 + mimeLength
  if (offset + 4 > body.length) return null
  const descriptionLength = body.readUInt32BE(offset)
  offset += 4 + descriptionLength + 16
  if (offset + 4 > body.length) return null
  const length = body.readUInt32BE(offset)
  offset += 4
  if (offset + length > body.length) return null
  return { type, data: body.subarray(offset, offset + length) }
}

/** Commentaire `METADATA_BLOCK_PICTURE` (base 64 d'un bloc `PICTURE`). */
export function vorbisPicture(value: string): EmbeddedPicture | null {
  return flacPicture(Buffer.from(value, 'base64'))
}
