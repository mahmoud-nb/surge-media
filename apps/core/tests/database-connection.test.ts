import { createRequire } from 'node:module'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MYSQL_SESSION_SQL, migrationConnection, mysqlConnectionUrl } from '#shared/database'
import { openSqlClient } from '../cli/lib/sql-client'

/**
 * Connexion à MySQL/MariaDB : `innodb_snapshot_isolation` coupé sur chaque connexion (shared/database.ts). Un faux
 * serveur MySQL note les requêtes reçues : le texte SQL traverse l'adaptateur Prisma puis le pilote `mariadb`, qui
 * relisent chacun l'URL ; une mise à jour de l'un ou de l'autre pourrait l'abîmer ou l'oublier sans erreur visible.
 */
describe('mysqlConnectionUrl', () => {
  const init = `initSql=${encodeURIComponent(MYSQL_SESSION_SQL)}`

  it('ajoute initSql sans toucher au reste de l’URL', () => {
    const url = 'mysql://surge:p%2Bw%40@db/media?allowPublicKeyRetrieval=true&ssl=true&connectionLimit=25'
    expect(mysqlConnectionUrl(url)).toBe(`${url}&${init}`)
  })

  it('garde un initSql déjà présent', () => {
    const url = 'mysql://surge@db/media?ssl=true&initSql=SET%09sql_mode%3D%27ANSI%27'
    expect(mysqlConnectionUrl(url)).toBe(url)
  })

  it('sans TLS, laisse le pilote demander la clé RSA de MySQL 8', () => {
    const key = 'allowPublicKeyRetrieval=true'
    expect(mysqlConnectionUrl('mysql://surge:p%40ss%2F@db:3306/media')).toBe(`mysql://surge:p%40ss%2F@db:3306/media?${key}&${init}`)
    expect(mysqlConnectionUrl('mysql://surge@db/media?ssl=false')).toBe(`mysql://surge@db/media?ssl=false&${key}&${init}`)
    expect(mysqlConnectionUrl('mysql://surge@db/media?initSql=SELECT%091')).toBe(`mysql://surge@db/media?initSql=SELECT%091&${key}`)
    // Choix de l'exploitant gardé ; inutile en TLS, où le mot de passe passe par le canal chiffré.
    expect(mysqlConnectionUrl('mysql://surge@db/media?allowPublicKeyRetrieval=false')).toBe(`mysql://surge@db/media?allowPublicKeyRetrieval=false&${init}`)
    expect(mysqlConnectionUrl('mysql://surge@db/media?ssl=true')).toBe(`mysql://surge@db/media?ssl=true&${init}`)
  })

  it('n’exécute la variable que sur MariaDB 11.6.2 et plus, sans espace dans la requête', () => {
    expect(MYSQL_SESSION_SQL).toMatch(/^SET\t@surge_media=NULL\t\/\*M!110602,SESSION\tinnodb_snapshot_isolation=OFF\*\/$/)
    expect(MYSQL_SESSION_SQL).not.toContain(' ')
  })
})

describe('migrationConnection : même TLS que le serveur', () => {
  const pg = 'postgresql://surge:p%40ss%2F@db:5432/media'
  const mysql = 'mysql://surge:p%40ss%2F@db:3306/media'
  const engine = (url: string, env = {}) => migrationConnection(url.startsWith('mysql') ? 'mysql' : 'postgresql', url, env)

  it('ne change rien sans TLS demandé', () => {
    for (const url of [pg, `${pg}?connection_limit=5`, `${pg}?sslmode=disable`, `${pg}?ssl=false`, mysql, `${mysql}?ssl=false`, `${mysql}?sslaccept=strict`]) {
      expect(engine(url, { NODE_EXTRA_CA_CERTS: '/ca.pem' })).toEqual({ url })
    }
    expect(migrationConnection('sqlite', 'file:./data/a.db?ssl=true', {})).toEqual({ url: 'file:./data/a.db?ssl=true' })
  })

  it.each([
    // Le pilote pg contrôle le certificat pour tous ces modes : jamais moins pour les migrations.
    [`${pg}?sslmode=verify-full`, `${pg}?sslmode=require&sslaccept=strict`],
    [`${pg}?sslmode=require`, `${pg}?sslmode=require&sslaccept=strict`],
    [`${pg}?sslmode=prefer`, `${pg}?sslmode=require&sslaccept=strict`],
    [`${pg}?sslmode=verify-ca`, `${pg}?sslmode=require&sslaccept=strict`],
    [`${pg}?ssl=true`, `${pg}?ssl=true&sslmode=require&sslaccept=strict`],
    [`${pg}?sslnegotiation=direct`, `${pg}?sslnegotiation=direct&sslmode=require&sslaccept=strict`],
    [`${pg}?sslmode=verify-full&schema=media`, `${pg}?sslmode=require&schema=media&sslaccept=strict`],
    // Contrôle écarté par l'exploitant : chiffré, sans plus.
    [`${pg}?sslmode=no-verify`, `${pg}?sslmode=require&sslaccept=accept_invalid_certs`],
    [`${pg}?sslmode=require&uselibpqcompat=true`, `${pg}?sslmode=require&uselibpqcompat=true&sslaccept=accept_invalid_certs`],
    [`${pg}?sslmode=verify-full&uselibpqcompat=true`, `${pg}?sslmode=require&uselibpqcompat=true&sslaccept=strict`],
    [`${pg}?sslmode=require&sslaccept=accept_invalid_certs`, `${pg}?sslmode=require&sslaccept=accept_invalid_certs`],
    [`${mysql}?ssl=true`, `${mysql}?ssl=true&sslaccept=strict`],
    [`${mysql}?ssl=true&sslaccept=accept_invalid_certs`, `${mysql}?ssl=true&sslaccept=accept_invalid_certs`],
  ])('%s', (url, expected) => {
    expect(engine(url)).toEqual({ url: expected })
  })

  it('donne au moteur l’autorité que le serveur utilise', () => {
    const ca = (query: string, env: Record<string, string>) => engine(`${pg}?${query}`, env).caFile
    expect(ca('sslmode=verify-full', { NODE_EXTRA_CA_CERTS: '/extra.pem' })).toBe('/extra.pem')
    expect(ca('sslmode=verify-full', { NODE_EXTRA_CA_CERTS: '/extra.pem', SSL_CERT_FILE: '/openssl.pem' })).toBe('/openssl.pem')
    expect(ca('sslmode=verify-full&sslrootcert=/root.pem', { NODE_EXTRA_CA_CERTS: '/extra.pem', SSL_CERT_FILE: '/openssl.pem' })).toBe('/root.pem')
    expect(engine(`${mysql}?ssl=true`, { NODE_EXTRA_CA_CERTS: '/extra.pem' }).caFile).toBe('/extra.pem')
  })

  // pg 9 annonce que `require` et `verify-ca` cesseront de contrôler le certificat : à traiter avant cette mise à jour.
  it('le pilote pg contrôle bien le certificat pour ces modes', () => {
    const adapter = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))
    const { parse } = createRequire(adapter.resolve('pg'))('pg-connection-string') as { parse: (url: string) => { ssl?: { rejectUnauthorized?: boolean, checkServerIdentity?: unknown } } }
    for (const mode of ['prefer', 'require', 'verify-ca', 'verify-full']) {
      expect(parse(`${pg}?sslmode=${mode}`).ssl, mode).toEqual({})
    }
    expect(parse(`${pg}?sslmode=no-verify`).ssl).toEqual({ rejectUnauthorized: false })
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
