import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliContext } from '../cli/database'
import { createTranslator, type Locale } from '../cli/i18n'
import { compareMigrations, migrationDirs, readStartupMigrations, type MigrationRow } from '../cli/lib/migrations'
import { runServer, SERVER_ENTRY, warnPendingMigrations } from '../cli/server'
import type { DatabaseProvider } from '../shared/database'

/**
 * Avertissement de `surge-media start` et `worker` quand la base n'a pas reçu toutes les migrations de la version
 * installée. SQLite : vraies bases et vraies migrations du paquet. PostgreSQL et MySQL : faux pilotes à la place de
 * ceux du serveur construit, pour les réponses de la base, et vrais pilotes pour une base injoignable.
 */

const ROOT = join(import.meta.dirname, '..')
const require = createRequire(import.meta.url)

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surge-migrations-'))
  for (const name of ['DATABASE_PROVIDER', 'DATABASE_URL', 'NUXT_LOG_FORMAT', 'NUXT_SITE_URL']) vi.stubEnv(name, undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const applied = (name: string): MigrationRow => ({ migration_name: name, finished_at: '2026-12-01T00:00:00Z', rolled_back_at: null })
const failed = (name: string): MigrationRow => ({ migration_name: name, finished_at: null, rolled_back_at: null })

function context(packageDir: string, locale: Locale = 'fr'): CliContext {
  return { t: createTranslator(locale), packageDir, instanceDir: dir, isSource: false }
}

/** Lignes écrites par l'avertissement : niveau, événement, message, champs. */
async function warnings(ctx: CliContext, env: Record<string, string>) {
  const lines: unknown[][] = []
  await warnPendingMigrations(ctx, env, (...line) => lines.push(line))
  return lines
}

/** Ligne attendue, quel que soit son message. */
const pending = (count: number) => ['warn', 'database.migrations.pending', expect.any(String), { count }]

describe('compareMigrations', () => {
  const available = ['1_init', '2_roles', '3_sso']

  it('distingue les migrations appliquées, en attente, en échec et inconnues', () => {
    expect(compareMigrations(available.map(applied), available)).toEqual({ available: 3, applied: 3, pending: [], failed: [], unknown: [] })
    expect(compareMigrations([applied('1_init'), failed('2_roles')], available)).toEqual({ available: 3, applied: 1, pending: ['3_sso'], failed: ['2_roles'], unknown: [] })
    expect(compareMigrations([...available, '4_next'].map(applied), available)).toMatchObject({ pending: [], unknown: ['4_next'] })
  })

  it('migration annulée puis appliquée de nouveau : à jour', () => {
    const rolledBack = { ...failed('3_sso'), rolled_back_at: '2026-12-02T00:00:00Z' }
    expect(compareMigrations([applied('1_init'), applied('2_roles'), rolledBack], available)).toMatchObject({ pending: ['3_sso'], failed: [] })
    expect(compareMigrations([...available.map(applied), rolledBack], available)).toMatchObject({ pending: [], failed: [] })
  })
})

describe('SQLite', () => {
  const env = { DATABASE_PROVIDER: 'sqlite', DATABASE_URL: 'file:./data/media.db' }
  const migrations = migrationDirs(ROOT, 'sqlite')!

  /** Base de l'installation, avec la table des migrations de Prisma si des lignes sont données. */
  function database(rows?: MigrationRow[]) {
    const Database = require('better-sqlite3') as new (path: string) => { exec: (sql: string) => void, prepare: (sql: string) => { run: (...params: unknown[]) => void }, close: () => void }
    mkdirSync(join(dir, 'data'))
    const db = new Database(join(dir, 'data', 'media.db'))
    db.exec('CREATE TABLE "User" ("id" TEXT PRIMARY KEY)')
    if (rows) {
      db.exec('CREATE TABLE "_prisma_migrations" ("migration_name" TEXT NOT NULL, "finished_at" DATETIME, "rolled_back_at" DATETIME)')
      const insert = db.prepare('INSERT INTO "_prisma_migrations" VALUES (?, ?, ?)')
      for (const row of rows) insert.run(row.migration_name, row.finished_at, row.rolled_back_at)
    }
    db.close()
  }

  it('base à jour : rien', async () => {
    database(migrations.map(applied))
    expect(await warnings(context(ROOT), env)).toEqual([])
  })

  it('base en retard : nombre de migrations, serveur à arrêter et commande, en français et en anglais', async () => {
    database(migrations.slice(0, -2).map(applied))
    expect(await warnings(context(ROOT), env)).toEqual([['warn', 'database.migrations.pending', expect.stringMatching(/en attente : 2\..*arrêtez SurgeMedia, lancez « surge-media db migrate »/), { count: 2 }]])
    expect(await warnings(context(ROOT, 'en'), env)).toEqual([['warn', 'database.migrations.pending', expect.stringMatching(/Pending migrations: 2\..*stop SurgeMedia, run "surge-media db migrate"/), { count: 2 }]])
  })

  it('migration en échec : signalée à part', async () => {
    database([...migrations.slice(0, -1).map(applied), failed(migrations.at(-1)!)])
    expect(await warnings(context(ROOT), env)).toEqual([['warn', 'database.migrations.failed', expect.stringContaining('en échec : 1.'), { count: 1 }]])
  })

  it('base vide ou fichier absent : toutes les migrations attendent', async () => {
    expect(await warnings(context(ROOT), env)).toEqual([pending(migrations.length)])
    database()
    expect(await warnings(context(ROOT), env)).toEqual([pending(migrations.length)])
  })

  it('fichier illisible ou configuration invalide : rien, le serveur signale la panne', async () => {
    mkdirSync(join(dir, 'data'))
    writeFileSync(join(dir, 'data', 'media.db'), 'ceci n’est pas une base SQLite'.repeat(50))
    expect(await warnings(context(ROOT), env)).toEqual([])
    expect(await warnings(context(ROOT), { ...env, DATABASE_PROVIDER: 'oracle' })).toEqual([])
    expect(await warnings(context(ROOT), { ...env, DATABASE_PROVIDER: 'postgresql' })).toEqual([])
  })
})

/** Paquet réduit : deux migrations par fournisseur, serveur construit factice et ses pilotes. */
function fakePackage(): string {
  const packageDir = join(dir, 'package')
  const write = (path: string, content: string) => {
    mkdirSync(join(packageDir, path, '..'), { recursive: true })
    writeFileSync(join(packageDir, path), content)
  }
  for (const provider of ['postgresql', 'mysql']) {
    for (const name of ['1_init', '2_sso']) write(`prisma/migrations/${provider}/${name}/migration.sql`, '')
  }
  write('package.json', '{}')
  write(SERVER_ENTRY, 'import { writeFileSync } from \'node:fs\'\nwriteFileSync(\'started\', \'\')\n')
  // Réponse choisie par le nom de la base.
  const answer = (missing: string, denied: string) => `
    const done = name => ({ migration_name: name, finished_at: new Date(), rolled_back_at: null })
    module.exports.answer = async (url, sql) => {
      if (!sql.includes('_prisma_migrations')) return []
      if (url.includes('/current')) return [done('1_init'), done('2_sso')]
      if (url.includes('/behind')) return [done('1_init')]
      throw Object.assign(new Error('refused'), url.includes('/empty') ? ${missing} : ${denied})
    }`
  write('.output/server/node_modules/pg/answer.js', answer('{ code: \'42P01\' }', '{ code: \'42501\' }'))
  write('.output/server/node_modules/pg/index.js', `
    const { answer } = require('./answer.js')
    exports.Client = class {
      constructor({ connectionString }) { this.url = connectionString }
      on() {}
      connect() { return this.url.includes('/silent') ? new Promise(() => {}) : Promise.resolve() }
      async query(sql) { return { rows: await answer(this.url, sql), rowCount: 0 } }
      async end() {}
    }`)
  write('.output/server/node_modules/mariadb/answer.js', answer('{ errno: 1146 }', '{ errno: 1142 }'))
  write('.output/server/node_modules/mariadb/index.js', `
    const { answer } = require('./answer.js')
    exports.createConnection = async url => ({ query: sql => answer(url, sql), end: async () => {} })`)
  return packageDir
}

describe.each([
  ['postgresql', 'postgresql://surge:secret@127.0.0.1:1'],
  ['mysql', 'mysql://surge:secret@127.0.0.1:1'],
] as const)('%s', (provider, server) => {
  const env = (database: string) => ({ DATABASE_PROVIDER: provider, DATABASE_URL: `${server}/${database}` })

  it('base à jour : rien', async () => {
    expect(await warnings(context(fakePackage()), env('current'))).toEqual([])
  })

  it('base en retard ou vide : nombre de migrations et commande', async () => {
    const ctx = context(fakePackage())
    expect(await warnings(ctx, env('behind'))).toEqual([['warn', 'database.migrations.pending', expect.stringMatching(/en attente : 1\..*lancez « surge-media db migrate »/), { count: 1 }]])
    expect(await warnings(ctx, env('empty'))).toEqual([pending(2)])
  })

  it('table des migrations refusée à cet utilisateur : rien', async () => {
    expect(await warnings(context(fakePackage()), env('denied'))).toEqual([])
  })

  it('base injoignable (vrai pilote) : rien', async () => {
    // Pilote de l'adaptateur Prisma, faute de serveur construit (`.output`). Le serveur coupe chaque connexion.
    const serverEntry = relative(ROOT, require.resolve(provider === 'postgresql' ? '@prisma/adapter-pg' : '@prisma/adapter-mariadb'))
    const attempts: Socket[] = []
    const refusing = createServer((socket) => {
      attempts.push(socket)
      socket.on('error', () => {})
      socket.destroy()
    })
    await new Promise<void>(done => refusing.listen(0, '127.0.0.1', done))
    const url = `${provider}://surge:secret@127.0.0.1:${(refusing.address() as AddressInfo).port}/media`
    try {
      const options = { provider: provider as DatabaseProvider, packageDir: ROOT, instanceDir: dir, serverEntry }
      expect(await readStartupMigrations({ ...options, url })).toBeNull()
      expect(attempts.length).toBeGreaterThan(0)
    }
    finally {
      await new Promise(done => refusing.close(done))
    }
  })
})

describe('surge-media start', () => {
  it.each(['behind', 'silent'])('lance le serveur, que la base réponde ou non (%s)', async (database) => {
    const packageDir = fakePackage()
    writeFileSync(join(dir, '.env'), `DATABASE_PROVIDER=postgresql\nDATABASE_URL=postgresql://surge@127.0.0.1:1/${database}\n`)
    const probe = createServer()
    await new Promise<void>(done => probe.listen(0, '127.0.0.1', done))
    const port = (probe.address() as AddressInfo).port
    await new Promise(done => probe.close(done))
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)

    const started = performance.now()
    await runServer(context(packageDir), 'web', { port: String(port) })

    expect(performance.now() - started).toBeLessThan(5_000)
    expect(exit.mock.calls).toEqual([[0]])
    expect(existsSync(join(dir, 'started'))).toBe(true)
    expect(warn).toHaveBeenCalledTimes(database === 'behind' ? 1 : 0)
  })
})
