import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sqliteFilePath, type DatabaseProvider } from '../../shared/database'
import type { MigrationsInfo } from './diagnose/report'
import { openSqlClient, type SqlClient } from './sql-client'

/**
 * État des migrations de la base, lu sans la CLI Prisma (plusieurs secondes) : dossiers du paquet comparés à la table
 * `_prisma_migrations`. Commun à `surge-media diagnose` et à l'avertissement de `surge-media start` et `worker`.
 */

export interface MigrationRow {
  migration_name: string
  finished_at: unknown
  rolled_back_at: unknown
}

/** Migrations du paquet pour ce fournisseur, dans l'ordre ; null si le dossier est illisible. */
export function migrationDirs(packageDir: string, provider: DatabaseProvider): string[] | null {
  const dir = join(packageDir, 'prisma', 'migrations', provider)
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(join(dir, entry.name, 'migration.sql')))
      .map(entry => entry.name)
      .sort()
  }
  catch {
    return null
  }
}

export function readMigrationRows(db: SqlClient): Promise<MigrationRow[]> {
  const q = db.quote
  return db.query(`SELECT ${q('migration_name')}, ${q('finished_at')}, ${q('rolled_back_at')} FROM ${q('_prisma_migrations')}`)
}

export function compareMigrations(rows: MigrationRow[], available: string[] | null): MigrationsInfo {
  const applied = new Set(rows.filter(row => row.finished_at !== null && row.rolled_back_at === null).map(row => row.migration_name))
  const failed = rows.filter(row => row.finished_at === null && row.rolled_back_at === null).map(row => row.migration_name)
  if (!available) return { available: 0, applied: applied.size, pending: [], failed, unknown: [] }
  return {
    available: available.length,
    applied: applied.size,
    pending: available.filter(name => !applied.has(name) && !failed.includes(name)),
    failed,
    unknown: [...applied].filter(name => !available.includes(name)).sort(),
  }
}

/** Table absente (base neuve), à distinguer d'un accès refusé ou d'un fichier illisible. */
function isMissingTable(error: unknown): boolean {
  const { code, errno, message } = error as { code?: unknown, errno?: unknown, message?: unknown }
  return code === '42P01' // PostgreSQL : undefined_table
    || errno === 1146 // MySQL, MariaDB : ER_NO_SUCH_TABLE
    || (typeof message === 'string' && message.startsWith('no such table')) // SQLite
}

/**
 * Migrations de la base au démarrage du serveur ; null si l'état ne peut pas être lu (base injoignable, accès refusé) :
 * le serveur signalera lui-même la panne, et un nombre faux serait pire que rien. Un fichier SQLite absent compte
 * comme une base vide, car le serveur le crée, sans aucune table.
 */
export async function readStartupMigrations(options: { provider: DatabaseProvider, url: string, packageDir: string, instanceDir: string, serverEntry: string }): Promise<MigrationsInfo | null> {
  const available = migrationDirs(options.packageDir, options.provider)
  if (!available) return null
  if (options.provider === 'sqlite' && !existsSync(resolve(options.instanceDir, sqliteFilePath(options.url)))) {
    return compareMigrations([], available)
  }
  let db: SqlClient | undefined
  try {
    db = await openSqlClient(options)
    const rows = await readMigrationRows(db).catch((error: unknown) => {
      if (isMissingTable(error)) return []
      throw error
    })
    return compareMigrations(rows, available)
  }
  catch {
    return null
  }
  finally {
    await db?.close().catch(() => undefined)
  }
}
