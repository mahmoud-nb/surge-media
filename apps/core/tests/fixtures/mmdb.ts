import { addressBytes } from '../../server/lib/analytics/mmdb'

/**
 * Écrit une petite base au format MaxMind DB 2.0 pour les tests : aucun fichier GeoIP réel dans le dépôt (licences).
 * Adresses des plages réservées à la documentation (RFC 5737, RFC 3849).
 */

export type FixtureValue = string | number | bigint | boolean | { double: number } | { pointer: number } | FixtureValue[] | { map: Record<string, FixtureValue> }

const EXTENDED = 7

function header(type: number, size: number): number[] {
  const [low, extra] = size < 29 ? [size, []] : size < 285 ? [29, [size - 29]] : [30, [(size - 285) >> 8, (size - 285) & 0xFF]]
  return type > EXTENDED ? [low, type - EXTENDED, ...extra] : [(type << 5) | low, ...extra]
}

function unsigned(value: bigint): number[] {
  const bytes: number[] = []
  for (let rest = value; rest > 0n; rest >>= 8n) bytes.unshift(Number(rest & 0xFFn))
  return bytes
}

export function encode(value: FixtureValue): number[] {
  if (typeof value === 'string') {
    const bytes = [...Buffer.from(value, 'utf8')]
    return [...header(2, bytes.length), ...bytes]
  }
  if (typeof value === 'number') {
    const bytes = unsigned(BigInt(value))
    return [...header(value > 0xFFFF ? 6 : 5, bytes.length), ...bytes]
  }
  if (typeof value === 'bigint') {
    const bytes = unsigned(value)
    return [...header(9, bytes.length), ...bytes]
  }
  if (typeof value === 'boolean') return header(14, value ? 1 : 0)
  if (Array.isArray(value)) return [...header(11, value.length), ...value.flatMap(encode)]
  if ('double' in value) {
    const bytes = Buffer.alloc(8)
    bytes.writeDoubleBE(value.double)
    return [...header(3, 8), ...bytes]
  }
  if ('pointer' in value) return [(1 << 5) | (value.pointer >> 8), value.pointer & 0xFF]
  const entries = Object.entries(value.map)
  return [...header(7, entries.length), ...entries.flatMap(([key, item]) => [...encode(key), ...encode(item)])]
}

export interface FixtureOptions {
  recordSize?: 24 | 28 | 32
  ipVersion?: 4 | 6
  type?: string
  builtAt?: number
  metadata?: Record<string, FixtureValue>
}

/** `networks` : plage CIDR → valeur ; `{ pointer }` renvoie à un décalage de la section de données. */
export function buildMmdb(networks: Record<string, FixtureValue>, options: FixtureOptions = {}): Buffer {
  const { recordSize = 24, ipVersion = 6, type = 'Test-Country', builtAt = Date.UTC(2026, 11, 1), metadata = {} } = options
  interface Node { children: (Node | { data: number } | null)[] }
  const root: Node = { children: [null, null] }
  const data: number[] = []

  for (const [network, value] of Object.entries(networks)) {
    const [address, length] = network.split('/') as [string, string]
    const bytes = addressBytes(address)!
    const ipv4 = bytes.length === 4
    const bits = [...(ipv4 && ipVersion === 6 ? Array<number>(96).fill(0) : []), ...[...bytes].flatMap(byte => Array.from({ length: 8 }, (_, index) => (byte >> (7 - index)) & 1))]
    const depth = Number(length) + (ipv4 && ipVersion === 6 ? 96 : 0)
    let node = root
    for (const bit of bits.slice(0, depth - 1)) {
      let next = node.children[bit]
      if (!next || 'data' in next) {
        next = { children: [null, null] }
        node.children[bit] = next
      }
      node = next
    }
    node.children[bits[depth - 1]!] = { data: data.length }
    data.push(...encode(value))
  }

  const nodes: Node[] = []
  const index = new Map<Node, number>()
  const visit = (node: Node) => {
    index.set(node, nodes.length)
    nodes.push(node)
    for (const child of node.children) if (child && 'children' in child) visit(child)
  }
  visit(root)
  const tree = Buffer.alloc(nodes.length * recordSize / 4)
  nodes.forEach((node, position) => {
    const [left, right] = node.children.map(child => child === null ? nodes.length : 'data' in child ? nodes.length + 16 + child.data : index.get(child)!) as [number, number]
    const offset = position * recordSize / 4
    if (recordSize === 24) {
      tree.writeUIntBE(left, offset, 3)
      tree.writeUIntBE(right, offset + 3, 3)
    }
    else if (recordSize === 32) {
      tree.writeUInt32BE(left, offset)
      tree.writeUInt32BE(right, offset + 4)
    }
    else {
      tree.writeUIntBE(left & 0xFFFFFF, offset, 3)
      tree.writeUInt8(((left >>> 24) << 4) | (right >>> 24), offset + 3)
      tree.writeUIntBE(right & 0xFFFFFF, offset + 4, 3)
    }
  })
  const meta = encode({ map: {
    binary_format_major_version: 2,
    binary_format_minor_version: 0,
    build_epoch: BigInt(builtAt / 1000),
    database_type: type,
    ip_version: ipVersion,
    node_count: nodes.length,
    record_size: recordSize,
    languages: ['en', 'fr'],
    ...metadata,
  } })
  return Buffer.concat([tree, Buffer.alloc(16), Buffer.from(data), Buffer.from('\xAB\xCD\xEFMaxMind.com', 'latin1'), Buffer.from(meta)])
}

/** Enregistrement d'une base de pays (GeoLite2-Country). */
export const country = (code: string): FixtureValue => ({ map: { continent: { map: { code: 'EU' } }, country: { map: { iso_code: code, geoname_id: 3017382 } } } })
