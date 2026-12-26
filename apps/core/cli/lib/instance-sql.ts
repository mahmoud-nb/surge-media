import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_DATABASE_PROVIDER, DEFAULT_SQLITE_URL, detectDatabaseProvider, isDatabaseProvider } from '../../shared/database'
import type { CliContext } from '../database'
import { SERVER_ENTRY } from '../server'
import { readEnvFile } from './env-file'
import { ENV_FILE } from './project'
import { openSqlClient, type SqlClient } from './sql-client'

/**
 * Base de l'installation pour les commandes d'administration (`user mfa-reset`, `sso disable`…) : DATABASE_PROVIDER et
 * DATABASE_URL de l'environnement, sinon du .env de l'installation. `docker compose exec` n'hérite pas de ce que prépare
 * docker/entrypoint.sh : comme lui, DATABASE_URL_FILE est lu, et un fournisseur absent se déduit de l'URL. Erreur au
 * message traduit si le fournisseur est inconnu ou la connexion impossible.
 */
export async function openInstanceSqlClient(ctx: CliContext): Promise<SqlClient> {
  const env = readEnvFile(join(ctx.instanceDir, ENV_FILE))
  const connectionError = (error: unknown) => new Error(ctx.t('sql.connection', { message: error instanceof Error ? error.message : String(error) }), { cause: error })

  let url = process.env.DATABASE_URL
  if (!url && process.env.DATABASE_URL_FILE) {
    try {
      url = readFileSync(process.env.DATABASE_URL_FILE, 'utf8').trim()
    }
    catch (error) {
      throw connectionError(error)
    }
  }
  url ||= env.DATABASE_URL || DEFAULT_SQLITE_URL

  const provider = process.env.DATABASE_PROVIDER || env.DATABASE_PROVIDER || detectDatabaseProvider(url) || DEFAULT_DATABASE_PROVIDER
  if (!isDatabaseProvider(provider)) throw new Error(ctx.t('sql.provider', { provider }))
  try {
    return await openSqlClient({ provider, url, packageDir: ctx.packageDir, instanceDir: ctx.instanceDir, serverEntry: SERVER_ENTRY })
  }
  catch (error) {
    throw connectionError(error)
  }
}
