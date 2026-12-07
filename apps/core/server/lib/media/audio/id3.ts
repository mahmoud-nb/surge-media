import type { ByteSource } from '../video/source'
import { MAX_AUDIO_ELEMENTS, unreadableAudio } from './analysis'
import { id3Header, type Id3Header, syncsafe } from './mpeg-frame'

/**
 * Balises ID3v2 (id3.org, versions 2.2 à 2.4) : présence de balises et de pochette (`APIC`, `PIC`), sans lire
 * les données des trames (une pochette peut peser plusieurs Mio). Lecture par en-têtes de trame, bornée.
 */

export interface Id3Summary {
  hasTags: boolean
  hasPicture: boolean
}

/** Trames d'une balise dont l'en-tête est à `start` : parcours arrêté au bourrage ou à la première incohérence. */
export async function id3Frames(source: ByteSource, start: number, header: Id3Header): Promise<Id3Summary> {
  const summary: Id3Summary = { hasTags: false, hasPicture: false }
  const footer = header.major === 4 && (header.flags & 0x10) !== 0
  const end = start + header.length - (footer ? 10 : 0)
  let position = start + 10
  // ID3v2.2 compressé : trames illisibles sans décompression (jamais vu en pratique).
  if (header.major === 2 && header.flags & 0x40) return { hasTags: end > position, hasPicture: false }
  if (header.flags & 0x40) {
    // En-tête étendu : v2.3, taille sur 32 bits sans elle-même ; v2.4, taille « syncsafe » qui l'inclut.
    const extended = await source.read(position, 4)
    const size = extended.length < 4 ? null : header.major === 4 ? syncsafe(extended, 0) : extended.readUInt32BE(0) + 4
    if (size === null || size < 4) return { hasTags: end > position, hasPicture: false }
    position += size
  }
  const idLength = header.major === 2 ? 3 : 4
  const headerLength = header.major === 2 ? 6 : 10
  for (let frames = 0; frames < MAX_AUDIO_ELEMENTS && position + headerLength <= end; frames++) {
    const head = await source.read(position, headerLength)
    if (head.length < headerLength) break
    const id = head.toString('latin1', 0, idLength)
    // Bourrage (octets nuls) ou données incohérentes : fin des trames.
    if (!/^[A-Z0-9]+$/.test(id)) break
    // v2.4 : taille « syncsafe » (certains logiciels écrivent un entier ordinaire : repli).
    const size = header.major === 2
      ? head.readUIntBE(3, 3)
      : header.major === 4 ? syncsafe(head, 4) ?? head.readUInt32BE(4) : head.readUInt32BE(4)
    summary.hasTags = true
    if (id === 'APIC' || id === 'PIC') summary.hasPicture = true
    position += headerLength + size
  }
  return summary
}

export interface LeadingId3 {
  /** Fin de la dernière balise (début du son ou du FLAC). */
  end: number
  tags: Id3Summary
  /** Plages [start, end) des balises, dans l'ordre (préparation : relues en entier). */
  ranges: { start: number, end: number }[]
}

/**
 * Balises ID3v2 qui se suivent à `offset` (certains fichiers en portent deux) : fin de la dernière et résumé.
 * Une balise qui dépasse le fichier le rend illisible.
 */
export async function leadingId3(source: ByteSource, offset = 0): Promise<LeadingId3> {
  const tags: Id3Summary = { hasTags: false, hasPicture: false }
  const ranges: LeadingId3['ranges'] = []
  let position = offset
  for (let count = 0; count < 8; count++) {
    const header = id3Header(await source.read(position, 10))
    if (!header) break
    if (position + header.length > source.size) throw unreadableAudio('ID3 tag exceeds the file.')
    const frames = await id3Frames(source, position, header)
    tags.hasTags ||= frames.hasTags
    tags.hasPicture ||= frames.hasPicture
    ranges.push({ start: position, end: position + header.length })
    position += header.length
  }
  return { end: position, tags, ranges }
}
