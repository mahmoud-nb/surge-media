import { createRequire } from 'node:module'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MYSQL_SESSION_SQL, mysqlConnectionUrl } from '#shared/database'
import { openSqlClient } from '../cli/lib/sql-client'

/**
 * Connexion à MySQL/MariaDB : `innodb_snapshot_isolation` coupé sur chaque connexion (shared/database.ts). Un faux
 * serveur MySQL note les requêtes reçues : le texte SQL traverse l'adaptateur Prisma puis le pilote `mariadb`, qui
 * relisent chacun l'URL ; une mise à jour de l'un ou de l'autre pourrait l'abîmer ou l'oublier sans erreur visible.
 */
describe('mysqlConnectionUrl', () => {
  const init = `initSql=${encodeURIComponent(MYSQL_SESSION_SQL)}`

  it('ajoute initSql sans toucher au reste de l’URL', () => {
    expect(mysqlConnectionUrl('mysql://surge:p%40ss%2F@db:3306/media')).toBe(`mysql://surge:p%40ss%2F@db:3306/media?${init}`)
    const url = 'mysql://surge:p%2Bw@db/media?allowPublicKeyRetrieval=true&ssl=true&connectionLimit=25'
    expect(mysqlConnectionUrl(url)).toBe(`${url}&${init}`)
  })

  it('garde un initSql déjà présent', () => {
    const url = 'mysql://surge@db/media?ssl=true&initSql=SET%09sql_mode%3D%27ANSI%27'
    expect(mysqlConnectionUrl(url)).toBe(url)
  })

  it('n’exécute la variable que sur MariaDB 11.6.2 et plus, sans espace dans la requête', () => {
    expect(MYSQL_SESSION_SQL).toMatch(/^SET\t@surge_media=NULL\t\/\*M!110602,SESSION\tinnodb_snapshot_isolation=OFF\*\/$/)
    expect(MYSQL_SESSION_SQL).not.toContain(' ')
  })
})

describe('ouverture des connexions', () => {
  let server: Server
  let url: string
  /** Requêtes reçues, une liste par connexion. */
  let connections: string[][]
  const sockets = new Set<Socket>()

  beforeEach(async () => {
    connections = []
    server = createServer(socket => serve(socket))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    url = `mysql://surge:secret@127.0.0.1:${(server.address() as AddressInfo).port}/media`
  })

  afterEach(async () => {
    for (const socket of sockets) socket.destroy()
    sockets.clear()
    await new Promise(resolve => server.close(resolve))
  })

  /** Paquet MySQL : longueur sur 3 octets, numéro de séquence, contenu. */
  function packet(sequence: number, payload: Buffer): Buffer {
    const header = Buffer.alloc(4)
    header.writeUIntLE(payload.length, 0, 3)
    header[3] = sequence
    return Buffer.concat([header, payload])
  }

  const OK = Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00])

  /** Le strict nécessaire du protocole : accueil, identifiants acceptés, « OK » à chaque commande. */
  function serve(socket: Socket) {
    const queries: string[] = []
    connections.push(queries)
    sockets.add(socket)
    socket.on('error', () => {})
    socket.write(packet(0, Buffer.concat([
      Buffer.from([0x0A]), Buffer.from('11.8.9-MariaDB\0'),
      Buffer.from([1, 0, 0, 0]), Buffer.from('12345678'), Buffer.from([0]), // connexion, début du défi
      Buffer.from([0x08, 0xA2]), // CONNECT_WITH_DB, PROTOCOL_41, TRANSACTIONS, SECURE_CONNECTION
      Buffer.from([45, 0x02, 0x00]), // utf8mb4, autocommit
      Buffer.from([0x08, 0x00, 21]), Buffer.alloc(10), // PLUGIN_AUTH, longueur du défi
      Buffer.from('123456789012\0'), Buffer.from('mysql_native_password\0'),
    ])))
    let buffer = Buffer.alloc(0)
    let authenticated = false
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUIntLE(0, 3)) {
        const payload = buffer.subarray(4, 4 + buffer.readUIntLE(0, 3))
        const sequence = buffer[3]!
        buffer = buffer.subarray(4 + payload.length)
        if (authenticated && payload[0] === 0x01) return socket.end() // COM_QUIT
        if (authenticated && payload[0] === 0x03) queries.push(payload.subarray(1).toString()) // COM_QUERY
        authenticated = true
        socket.write(packet(sequence + 1, OK))
      }
    })
  }

  it('l’adaptateur Prisma envoie l’instruction sur chaque connexion du pool', async () => {
    const adapter = await new PrismaMariaDb(mysqlConnectionUrl(`${url}?connectionLimit=3`)).connect()
    try {
      // Trois transactions à la fois : une connexion chacune.
      const transactions = await Promise.all([1, 2, 3].map(() => adapter.startTransaction()))
      await Promise.all(transactions.map(transaction => transaction.rollback()))
    }
    finally {
      await adapter.dispose()
    }
    const used = connections.filter(queries => queries.includes('BEGIN'))
    expect(used).toHaveLength(3)
    for (const queries of used) {
      expect(queries).toContain(MYSQL_SESSION_SQL)
      expect(queries.indexOf(MYSQL_SESSION_SQL)).toBeLessThan(queries.indexOf('BEGIN'))
    }
  })

  it('la CLI l’envoie aussi', async () => {
    // Pilote de l'adaptateur Prisma, faute de serveur construit (`.output`).
    const packageDir = dirname(createRequire(import.meta.url).resolve('@prisma/adapter-mariadb'))
    const db = await openSqlClient({ provider: 'mysql', url, packageDir, instanceDir: packageDir, serverEntry: 'index.js' })
    await db.close()
    expect(connections).toEqual([expect.arrayContaining([MYSQL_SESSION_SQL])])
  })
})
