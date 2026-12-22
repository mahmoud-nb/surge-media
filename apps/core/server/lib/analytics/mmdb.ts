import { isIPv4, isIPv6 } from 'node:net'

/**
 * Lecture d'une base GeoIP au format MaxMind DB 2.x (`.mmdb` : GeoLite2, GeoIP2, DB-IP, IPinfo), sans dépendance
 * (architecture-analytics, AN21) : https://maxmind.github.io/MaxMind-DB/. Fichier entier en mémoire ; seul le pays d'une
 * adresse en est tiré. Fonctions pures, sans accès au disque ni au réseau.
 *
 *   [arbre de recherche][16 octets nuls][données]…[\xAB\xCD\xEFMaxMind.com][métadonnées]
 */

const METADATA_MARKER = Buffer.from('\xAB\xCD\xEFMaxMind.com', 'latin1')
/** Les métadonnées tiennent dans les 128 derniers Kio du fichier (spécification). */
const METADATA_MAX_BYTES = 128 * 1024
/** Octets nuls entre l'arbre et les données. */
const DATA_SEPARATOR = 16
/** Imbrications et pointeurs au plus : un fichier corrompu ne boucle pas. */
const MAX_DEPTH = 32

export class MmdbError extends Error {}

type MmdbValue = string | number | bigint | boolean | Buffer | MmdbValue[] | { [key: string]: MmdbValue }

/** Décode la valeur placée à `offset` ; les pointeurs sont relatifs à `base`. */
function decode(buffer: Buffer, base: number, offset: number, depth = 0): { value: MmdbValue, next: number } {
  if (depth > MAX_DEPTH) throw new MmdbError('data nested too deeply')
  const control = buffer.readUInt8(offset++)
  let type = control >> 5

  if (type === 1) {
    const size = (control >> 3) & 3
    const high = control & 7
    let pointer: number
    if (size === 0) pointer = high * 0x100 + buffer.readUInt8(offset)
    else if (size === 1) pointer = high * 0x10000 + buffer.readUInt16BE(offset) + 2048
    else if (size === 2) pointer = high * 0x1000000 + buffer.readUIntBE(offset, 3) + 526_336
    else pointer = buffer.readUInt32BE(offset)
    return { value: decode(buffer, base, base + pointer, depth + 1).value, next: offset + size + 1 }
  }

  if (type === 0) type = 7 + buffer.readUInt8(offset++)
  let size = control & 0x1F
  if (size === 29) {
    size = 29 + buffer.readUInt8(offset)
    offset += 1
  }
  else if (size === 30) {
    size = 285 + buffer.readUInt16BE(offset)
    offset += 2
  }
  else if (size === 31) {
    size = 65_821 + buffer.readUIntBE(offset, 3)
    offset += 3
  }

  // Tableaux et objets : `size` est un nombre d'éléments ; booléens : la valeur elle-même ; sinon des octets.
  if (type === 7) {
    const map: Record<string, MmdbValue> = {}
    for (let index = 0; index < size; index++) {
      const key = decode(buffer, base, offset, depth + 1)
      const item = decode(buffer, base, key.next, depth + 1)
      map[String(key.value)] = item.value
      offset = item.next
    }
    return { value: map, next: offset }
  }
  if (type === 11) {
    const items: MmdbValue[] = []
    for (let index = 0; index < size; index++) {
      const item = decode(buffer, base, offset, depth + 1)
      items.push(item.value)
      offset = item.next
    }
    return { value: items, next: offset }
  }
  if (type === 14) return { value: size !== 0, next: offset }

  const next = offset + size
  if (next > buffer.length) throw new MmdbError('data past the end of the file')
  switch (type) {
    case 2: return { value: buffer.toString('utf8', offset, next), next }
    case 3: return { value: buffer.readDoubleBE(offset), next }
    case 4: return { value: buffer.subarray(offset, next), next }
    case 5:
    case 6: return { value: size === 0 ? 0 : buffer.readUIntBE(offset, size), next }
    // Entier signé sur moins de 4 octets : positif, zéros de tête omis.
    case 8: return { value: size === 4 ? buffer.readInt32BE(offset) : size === 0 ? 0 : buffer.readUIntBE(offset, size), next }
    case 9:
    case 10: return { value: size === 0 ? 0n : BigInt(`0x${buffer.toString('hex', offset, next)}`), next }
    case 15: return { value: buffer.readFloatBE(offset), next }
    default: throw new MmdbError(`unknown data type ${type}`)
  }
}

/** Adresse IPv4 (4 octets) ou IPv6 (16) ; une IPv4 écrite en IPv6 (`::ffff:203.0.113.7`) redevient une IPv4. Null sinon. */
export function addressBytes(address: string): Uint8Array | null {
  if (isIPv4(address)) return Uint8Array.from(address.split('.'), Number)
  const zone = address.indexOf('%')
  let text = zone < 0 ? address : address.slice(0, zone)
  if (!isIPv6(text)) return null
  // Fin en notation pointée : convertie en deux groupes.
  const dotted = text.lastIndexOf(':') + 1
  if (text.includes('.')) {
    const [a, b, c, d] = text.slice(dotted).split('.').map(Number) as [number, number, number, number]
    text = `${text.slice(0, dotted)}${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`
  }
  const [head = '', tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => '0'), ...right]
  const bytes = new Uint8Array(16)
  groups.forEach((group, index) => {
    const value = Number.parseInt(group, 16)
    bytes[index * 2] = value >> 8
    bytes[index * 2 + 1] = value & 0xFF
  })
  const mapped = bytes.subarray(0, 10).every(byte => byte === 0) && bytes[10] === 0xFF && bytes[11] === 0xFF
  return mapped ? bytes.slice(12) : bytes
}

const record = (value: MmdbValue | undefined): Record<string, MmdbValue> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value) ? value : null

const isoCode = (value: MmdbValue | undefined): string | null =>
  typeof value === 'string' && /^[A-Z]{2}$/i.test(value) ? value.toUpperCase() : null

/**
 * Code ISO du pays d'un enregistrement : `country.iso_code` (GeoLite2, GeoIP2, DB-IP), sinon le pays d'enregistrement
 * de la plage (`registered_country`), sinon les champs à plat d'IPinfo (`country_code`, `country`).
 */
function countryOf(value: MmdbValue): string | null {
  const data = record(value)
  if (!data) return null
  return isoCode(record(data.country)?.iso_code)
    ?? isoCode(record(data.registered_country)?.iso_code)
    ?? isoCode(data.country_code)
    ?? isoCode(data.country)
}

export interface CountryDatabase {
  /** Type déclaré (« GeoLite2-Country ») et date de construction (ms). */
  type: string
  builtAt: number
  /** Code ISO 3166-1 alpha-2 ; null pour une adresse illisible ou absente de la base. */
  country: (address: string) => string | null
}

/** Ouvre une base lue en mémoire ; MmdbError si le fichier n'en est pas une. */
export function openCountryDatabase(buffer: Buffer): CountryDatabase {
  const marker = buffer.lastIndexOf(METADATA_MARKER)
  if (marker < 0 || buffer.length - marker > METADATA_MAX_BYTES) throw new MmdbError('not a MaxMind DB file')
  const metadataStart = marker + METADATA_MARKER.length
  let metadata: Record<string, MmdbValue> | null
  try {
    metadata = record(decode(buffer, metadataStart, metadataStart).value)
  }
  catch (error) {
    throw new MmdbError(`unreadable metadata: ${(error as Error).message}`)
  }
  const nodeCount = Number(metadata?.node_count)
  const recordSize = Number(metadata?.record_size)
  const ipVersion = Number(metadata?.ip_version)
  if (Number(metadata?.binary_format_major_version) !== 2) throw new MmdbError('unsupported format version')
  if (!Number.isSafeInteger(nodeCount) || nodeCount < 1 || ![24, 28, 32].includes(recordSize) || ![4, 6].includes(ipVersion)) {
    throw new MmdbError('invalid metadata')
  }
  const nodeBytes = recordSize / 4
  const treeBytes = nodeCount * nodeBytes
  const dataStart = treeBytes + DATA_SEPARATOR
  if (dataStart > marker) throw new MmdbError('truncated file')

  const child = (node: number, bit: number): number => {
    const offset = node * nodeBytes
    if (recordSize === 24) return buffer.readUIntBE(offset + bit * 3, 3)
    if (recordSize === 32) return buffer.readUInt32BE(offset + bit * 4)
    const middle = buffer.readUInt8(offset + 3)
    return bit === 0
      ? (middle >> 4) * 0x1000000 + buffer.readUIntBE(offset, 3)
      : (middle & 0x0F) * 0x1000000 + buffer.readUIntBE(offset + 4, 3)
  }

  // Racine des adresses IPv4 : 96 bits nuls dans un arbre IPv6.
  let ipv4Root = 0
  if (ipVersion === 6) for (let bit = 0; bit < 96 && ipv4Root < nodeCount; bit++) ipv4Root = child(ipv4Root, 0)

  /** Pays par enregistrement : quelques centaines dans une base de pays, chacun décodé une seule fois. */
  const countries = new Map<number, string | null>()

  return {
    type: typeof metadata?.database_type === 'string' ? metadata.database_type : 'unknown',
    builtAt: Number(metadata?.build_epoch ?? 0) * 1000,
    country(address) {
      const bytes = addressBytes(address)
      if (!bytes || (bytes.length === 16 && ipVersion === 4)) return null
      let node = bytes.length === 4 ? ipv4Root : 0
      for (let bit = 0; bit < bytes.length * 8 && node < nodeCount; bit++) {
        node = child(node, (bytes[bit >> 3]! >> (7 - (bit & 7))) & 1)
      }
      if (node <= nodeCount) return null
      let country = countries.get(node)
      if (country === undefined) {
        try {
          country = countryOf(decode(buffer, dataStart, treeBytes + node - nodeCount).value)
        }
        catch {
          country = null
        }
        // Base de villes : des millions d'enregistrements ; la mémoire reste bornée.
        if (countries.size >= 50_000) countries.clear()
        countries.set(node, country)
      }
      return country
    },
  }
}
