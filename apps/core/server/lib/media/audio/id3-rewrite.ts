import { MAX_AUDIO_ELEMENTS } from './analysis'
import { ID3_CHAPTER_KEPT, ID3_KEPT, ID3V22_NAMES } from './keep'
import { id3Header, syncsafe } from './mpeg-frame'
import { betterCover, type EmbeddedPicture } from './picture'

/**
 * Réécriture des balises ID3v2 d'un son (§ 7.3, DA5) : trames de la liste de conservation (keep.ts) réécrites en
 * une seule balise ID3v2.4, textes en UTF-8, sans bourrage ni désynchronisation ; images (`APIC`, `PIC`)
 * retirées, la meilleure devient la pochette. Lit les versions 2.2 à 2.4 (désynchronisation de la balise ou des
 * trames, en-tête étendu, regroupement, indicateur de longueur) ; une trame compressée ou chiffrée est retirée.
 * Chapitres (`CHAP`, `CTOC`) : seuls leurs titres et descriptions restent, et leurs positions en octets sont
 * effacées (elles changent avec la balise ; les instants suffisent). Pure, testée.
 */

export interface Id3Rewrite {
  /** Balise ID3v2.4 réécrite, ou null s'il ne reste aucune trame. */
  tag: Buffer | null
  /** Trames retirées (identifiants), `padding` pour le bourrage, `data` pour des octets illisibles. */
  removed: string[]
  cover: EmbeddedPicture | null
}

interface RawFrame {
  /** Identifiant v2.3 / v2.4 (v2.2 converti quand la trame est conservée). */
  id: string
  data: Buffer
}

/** Annule la désynchronisation (0xFF 0x00 → 0xFF). */
function resync(data: Buffer): Buffer {
  if (!data.includes(0xFF)) return data
  const out = Buffer.alloc(data.length)
  let length = 0
  for (let i = 0; i < data.length; i++) {
    out[length++] = data[i]!
    if (data[i] === 0xFF && data[i + 1] === 0x00) i++
  }
  return out.subarray(0, length)
}

/** Trames d'un contenu de balise (ou de chapitre), après en-tête étendu et désynchronisation de la balise. */
function parseFrames(body: Buffer, major: number, tagUnsync: boolean, removed: Set<string>): RawFrame[] {
  const idLength = major === 2 ? 3 : 4
  const headerLength = major === 2 ? 6 : 10
  const frames: RawFrame[] = []
  let position = 0
  for (let count = 0; count < MAX_AUDIO_ELEMENTS && position + headerLength <= body.length; count++) {
    const id = body.toString('latin1', position, position + idLength)
    if (!/^[A-Z0-9]+$/.test(id)) {
      removed.add(body.subarray(position).some(byte => byte !== 0) ? 'data' : 'padding')
      return frames
    }
    const size = major === 2
      ? body.readUIntBE(position + 3, 3)
      : major === 4 ? syncsafe(body, position + 4) ?? body.readUInt32BE(position + 4) : body.readUInt32BE(position + 4)
    const flags = major === 2 ? 0 : body.readUInt16BE(position + 8)
    const start = position + headerLength
    const name = major === 2 ? ID3V22_NAMES[id] ?? id : id
    if (start + size > body.length) {
      removed.add(name)
      return frames
    }
    let data = body.subarray(start, start + size)
    position = start + size
    if (major === 3) {
      // Compression (0x80) ou chiffrement (0x40) : illisible ; regroupement (0x20) : un octet de groupe.
      if (flags & 0x00C0) {
        removed.add(name)
        continue
      }
      if (flags & 0x0020) data = data.subarray(1)
    }
    else if (major === 4) {
      // Compression (0x08), chiffrement (0x04) ; groupe (0x40), indicateur de longueur (0x01), désynchronisation (0x02).
      if (flags & 0x000C) {
        removed.add(name)
        continue
      }
      if (flags & 0x0040) data = data.subarray(1)
      if (flags & 0x0001) data = data.subarray(4)
      if (flags & 0x0002 || tagUnsync) data = resync(data)
    }
    frames.push({ id: name, data })
  }
  if (position < body.length && body.subarray(position).some(byte => byte !== 0)) removed.add('data')
  else if (position < body.length) removed.add('padding')
  return frames
}

/** Chaîne terminée (0x00, ou 0x00 0x00 aligné en UTF-16) à `offset`. */
function terminated(data: Buffer, offset: number, encoding: number): { value: Buffer, next: number } {
  if (encoding === 1 || encoding === 2) {
    for (let i = offset; i + 1 < data.length; i += 2) {
      if (data[i] === 0 && data[i + 1] === 0) return { value: data.subarray(offset, i), next: i + 2 }
    }
    return { value: data.subarray(offset), next: data.length }
  }
  const end = data.indexOf(0, offset)
  return end < 0 ? { value: data.subarray(offset), next: data.length } : { value: data.subarray(offset, end), next: end + 1 }
}

/** UTF-16 avec marque d'ordre des octets par valeur (codage 1) ou UTF-16BE (codage 2) ; valeurs séparées par U+0000. */
function decodeUtf16(bytes: Buffer, bigEndian: boolean, withBom: boolean): string {
  const values: string[] = []
  let units: number[] = []
  let be = bigEndian
  let atStart = true
  const flush = () => {
    let value = ''
    for (let i = 0; i < units.length; i += 4096) value += String.fromCharCode(...units.slice(i, i + 4096))
    values.push(value)
    units = []
  }
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    if (atStart && withBom) {
      atStart = false
      if (bytes[i] === 0xFF && bytes[i + 1] === 0xFE) {
        be = false
        continue
      }
      if (bytes[i] === 0xFE && bytes[i + 1] === 0xFF) {
        be = true
        continue
      }
    }
    const unit = be ? bytes.readUInt16BE(i) : bytes.readUInt16LE(i)
    if (unit === 0) {
      flush()
      atStart = true
      continue
    }
    units.push(unit)
  }
  if (units.length || !values.length) flush()
  return values.join('\0')
}

/** Texte d'après son octet de codage (0 ISO-8859-1, 1 UTF-16 avec marque, 2 UTF-16BE, 3 UTF-8), ou null. */
function decodeText(encoding: number, bytes: Buffer): string | null {
  switch (encoding) {
    case 0: return bytes.toString('latin1')
    case 1: return decodeUtf16(bytes, false, true)
    case 2: return decodeUtf16(bytes, true, false)
    case 3: return bytes.toString('utf8')
    default: return null
  }
}

const utf8 = (text: string) => Buffer.from(text.replace(/\0+$/, ''), 'utf8')
const UTF8 = Buffer.from([3])

function syncsafeBytes(value: number): Buffer {
  return Buffer.from([(value >> 21) & 0x7F, (value >> 14) & 0x7F, (value >> 7) & 0x7F, value & 0x7F])
}

function serializeFrame(id: string, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from(id, 'latin1'), syncsafeBytes(data.length), Buffer.alloc(2), data])
}

/** Sous-trames d'un chapitre : titres et descriptions seulement, réécrits. */
function chapterFrames(body: Buffer, major: number, removed: Set<string>, parent: string): Buffer[] {
  const local = new Set<string>()
  const kept: Buffer[] = []
  for (const frame of parseFrames(body, major, false, local)) {
    const data = ID3_CHAPTER_KEPT.has(frame.id) ? textFrame(frame.data) : null
    if (data) kept.push(serializeFrame(frame.id, data))
    else local.add(frame.id)
  }
  for (const id of local) if (id !== 'padding') removed.add(`${parent}/${id}`)
  return kept
}

function textFrame(data: Buffer): Buffer | null {
  if (data.length < 1) return null
  const text = decodeText(data[0]!, data.subarray(1))
  return text === null ? null : Buffer.concat([UTF8, utf8(text)])
}

/** Contenu v2.4 d'une trame conservée, ou null si elle est illisible (retirée). */
function keptFrame(frame: RawFrame, major: number, removed: Set<string>): Buffer | null {
  const { id, data } = frame
  if (id === 'COMM') {
    if (data.length < 4) return null
    const encoding = data[0]!
    const description = terminated(data, 4, encoding)
    const [label, text] = [decodeText(encoding, description.value), decodeText(encoding, data.subarray(description.next))]
    if (label === null || text === null) return null
    return Buffer.concat([UTF8, data.subarray(1, 4), utf8(label), Buffer.alloc(1), utf8(text)])
  }
  if (id === 'CHAP') {
    const element = terminated(data, 0, 0)
    if (element.next + 16 > data.length) return null
    const times = Buffer.from(data.subarray(element.next, element.next + 16))
    // Positions en octets (début, fin) : effacées, la balise change de taille ; les instants restent.
    times.fill(0xFF, 8, 16)
    return Buffer.concat([element.value, Buffer.alloc(1), times, ...chapterFrames(data.subarray(element.next + 16), major, removed, 'CHAP')])
  }
  if (id === 'CTOC') {
    const element = terminated(data, 0, 0)
    if (element.next + 2 > data.length) return null
    let position = element.next + 2
    for (let i = 0; i < data[element.next + 1]!; i++) position = terminated(data, position, 0).next
    if (position > data.length) return null
    return Buffer.concat([data.subarray(0, position), ...chapterFrames(data.subarray(position), major, removed, 'CTOC')])
  }
  return id.startsWith('T') ? textFrame(data) : null
}

/** Image d'une trame `APIC` (v2.3 / v2.4) ou `PIC` (v2.2 : format sur trois lettres au lieu du type MIME). */
function picture(frame: RawFrame): EmbeddedPicture | null {
  const { data } = frame
  if (data.length < 4) return null
  const encoding = data[0]!
  const afterFormat = frame.id === 'PIC' ? 4 : terminated(data, 1, 0).next
  if (afterFormat >= data.length) return null
  const type = data[afterFormat]!
  const description = terminated(data, afterFormat + 1, encoding)
  return { type, data: data.subarray(description.next) }
}

/** Balises ID3v2 complètes (en-tête compris), dans l'ordre du fichier → une balise ID3v2.4 réécrite. */
export function rewriteId3(tags: Buffer[]): Id3Rewrite {
  const removed = new Set<string>()
  const kept: Buffer[] = []
  let cover: EmbeddedPicture | null = null
  for (const tag of tags) {
    const header = id3Header(tag)
    if (!header || header.length > tag.length) {
      removed.add('ID3')
      continue
    }
    const footer = header.major === 4 && (header.flags & 0x10) !== 0
    let body = tag.subarray(10, header.length - (footer ? 10 : 0))
    if (header.major < 4 && header.flags & 0x80) body = resync(body)
    // ID3v2.2 compressé : aucune trame lisible.
    if (header.major === 2 && header.flags & 0x40) {
      removed.add('ID3v2.2')
      continue
    }
    if (header.major >= 3 && header.flags & 0x40 && body.length >= 4) {
      // En-tête étendu (CRC, restrictions) : v2.3, taille sans elle-même ; v2.4, taille « syncsafe » qui l'inclut.
      const size = header.major === 4 ? syncsafe(body, 0) ?? body.length : body.readUInt32BE(0) + 4
      body = body.subarray(Math.min(size, body.length))
    }
    for (const frame of parseFrames(body, header.major, header.major === 4 && (header.flags & 0x80) !== 0, removed)) {
      if (frame.id === 'APIC' || frame.id === 'PIC') {
        cover = betterCover(cover, picture(frame))
        removed.add(frame.id)
        continue
      }
      const data = ID3_KEPT.has(frame.id) ? keptFrame(frame, header.major, removed) : null
      if (data) kept.push(serializeFrame(frame.id, data))
      else removed.add(frame.id)
    }
  }
  const frames = Buffer.concat(kept)
  const tag = kept.length ? Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0]), syncsafeBytes(frames.length), frames]) : null
  return { tag, removed: [...removed], cover }
}

/** Retraits qui ne sont que du bourrage (ne justifient pas, seuls, de réécrire le fichier). */
export function onlyPadding(removed: readonly string[]): boolean {
  return removed.every(entry => entry === 'padding')
}
