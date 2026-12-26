import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '../../server/generated/prisma/sqlite/client'

/** Base SQLite, en mémoire par défaut, avec toutes les migrations : unicité, cascades et transactions réelles. */
export async function memoryDatabase(url = ':memory:'): Promise<PrismaClient> {
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }), errorFormat: 'minimal' })
  const migrations = join(import.meta.dirname, '../../prisma/migrations/sqlite')
  for (const name of readdirSync(migrations, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
    const sql = readFileSync(join(migrations, name, 'migration.sql'), 'utf8').replace(/^--.*$/gm, '')
    for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await prisma.$executeRawUnsafe(statement)
  }
  return prisma
}
