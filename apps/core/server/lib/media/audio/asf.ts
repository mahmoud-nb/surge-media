import { type ByteSource, unreadable } from '../video/source'

/**
 * Lecteur borné de l'en-tête ASF (conteneur de WMA et de WMV ; Advanced Systems Format, Microsoft) : quels flux
 * porte le fichier, et est-il chiffré ? Sert seulement à distinguer un son d'une vidéo dès l'envoi et à refuser un
 * morceau protégé (.claude/architecture-audio-a2.md § 4) : durée et codecs viennent de ffprobe, dans la tâche. Pure,
 * testée.
 *
 * Un fichier ASF est une suite d'objets : GUID (16 octets) puis taille totale (64 bits, petit-boutiste). L'objet
 * d'en-tête, toujours le premier, contient les descriptions des flux.
 */

/** GUID tel qu'il est écrit dans le fichier (trois premiers groupes en petit-boutiste). */
function guid(value: string): string {
  const [a, b, c, d, e] = value.toLowerCase().split('-') as [string, string, string, string, string]
  const swap = (group: string) => group.match(/../g)!.reverse().join('')
  return swap(a) + swap(b) + swap(c) + d + e
}

const HEADER_OBJECT = guid('75B22630-668E-11CF-A6D9-00AA0062CE6C')
const STREAM_PROPERTIES = guid('B7DC0791-A9B7-11CF-8EE6-00C00C205365')
const HEADER_EXTENSION = guid('5FBF03B5-A92E-11CF-8EE3-00C00C205365')
const EXTENDED_STREAM_PROPERTIES = guid('14E6A5CB-C672-4332-8399-A96952065B5A')
/** Chiffrement de Windows Media (morceaux achetés, ou copiés d'un CD avec la protection contre la copie). */
const ENCRYPTION_OBJECTS = new Set([
  guid('2211B3FB-BD23-11D2-B4B7-00A0C955FC6E'),
  guid('298AE614-2622-4C17-B935-DAE07EE9289C'),
])
const AUDIO_STREAM = guid('F8699E40-5B4D-11CF-A8FD-00805F5C442B')
const VIDEO_STREAM = guid('BC19EFC0-5B4D-11CF-A8FD-00805F5C442B')

const OBJECT_HEADER = 24
/** Objet d'en-tête : nombre d'objets (4 octets) et deux octets réservés après l'en-tête d'objet. */
const HEADER_OBJECT_FIELDS = 6
/** Extension d'en-tête : GUID réservé, entier réservé, taille des données. */
const HEADER_EXTENSION_FIELDS = 22
/** Objets visités au plus (un en-tête normal en compte une dizaine). */
const MAX_OBJECTS = 1000
/** Description étendue d'un flux : lue au plus jusque-là (quelques centaines d'octets en pratique). */
const MAX_EXTENDED_PROPERTIES = 64 * 1024

export interface AsfHeader {
  hasAudio: boolean
  hasVideo: boolean
  encrypted: boolean
}

interface AsfObject {
  id: string
  body: number
  end: number
}

/** Objets qui se suivent entre `start` et `end` ; une taille incohérente rend le fichier illisible. */
async function* objects(source: ByteSource, start: number, end: number, visited: { count: number }): AsyncGenerator<AsfObject> {
  for (let offset = start; offset + OBJECT_HEADER <= end;) {
    if (++visited.count > MAX_OBJECTS) throw unreadable('Too many ASF objects.')
    const header = await source.read(offset, OBJECT_HEADER)
    if (header.length < OBJECT_HEADER) throw unreadable('Truncated ASF header.')
    const size = Number(header.readBigUInt64LE(16))
    if (size < OBJECT_HEADER || offset + size > end) throw unreadable('Invalid ASF object size.')
    yield { id: header.toString('hex', 0, 16), body: offset + OBJECT_HEADER, end: offset + size }
    offset += size
  }
}

export async function readAsfHeader(source: ByteSource): Promise<AsfHeader> {
  const start = await source.read(0, OBJECT_HEADER)
  if (start.length < OBJECT_HEADER || start.toString('hex', 0, 16) !== HEADER_OBJECT) throw unreadable('Missing ASF header.')
  const size = Number(start.readBigUInt64LE(16))
  if (size < OBJECT_HEADER + HEADER_OBJECT_FIELDS || size > source.size) throw unreadable('Invalid ASF header size.')

  const file: AsfHeader = { hasAudio: false, hasVideo: false, encrypted: false }
  const visited = { count: 0 }
  for await (const object of objects(source, OBJECT_HEADER + HEADER_OBJECT_FIELDS, size, visited)) {
    if (object.id === STREAM_PROPERTIES) {
      const type = (await source.read(object.body, 16)).toString('hex')
      if (type === AUDIO_STREAM) file.hasAudio = true
      else if (type === VIDEO_STREAM) file.hasVideo = true
    }
    else if (ENCRYPTION_OBJECTS.has(object.id)) {
      file.encrypted = true
    }
    else if (object.id === HEADER_EXTENSION) {
      // Un flux peut n'être décrit que dans l'extension : la présence du type « vidéo » suffit à l'écarter des sons.
      for await (const nested of objects(source, object.body + HEADER_EXTENSION_FIELDS, object.end, visited)) {
        if (nested.id !== EXTENDED_STREAM_PROPERTIES) continue
        const properties = await source.read(nested.body, Math.min(nested.end - nested.body, MAX_EXTENDED_PROPERTIES))
        if (properties.includes(Buffer.from(VIDEO_STREAM, 'hex'))) file.hasVideo = true
      }
    }
  }
  return file
}
