import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { jsonLogLine, LOG_SERVICE, type LogFields, type LogLevel } from '#shared/log'
import { readDatabaseEnv } from '../shared/database'
import type { CliContext } from './database'
import { langFromArgv } from './i18n'
import { readEnvFile } from './lib/env-file'
import { readStartupMigrations } from './lib/migrations'
import { sqliteDriverError } from './lib/native'
import { checkPort, findFreePort, listenHost, parsePort } from './lib/port'
import { ENV_FILE, packageVersion } from './lib/project'

/**
 * `surge-media start [--port]` : serveur web ; `surge-media worker [--port 3001]` : processus de travail du
 * traitement des vidéos (phase D3). Les deux lancent le même serveur construit (`.output/server/index.mjs` du
 * paquet), le second avec NUXT_SERVER_ROLE=worker : il exécute les tâches de la file et ne sert que /api/health
 * (sonde des conteneurs). Le code des médias dépend des imports automatiques de Nitro : il n'existe qu'une
 * seule construction, la CLI ne fait que la lancer.
 *
 *   - processus enfant `node --env-file=<installation>/.env <entrée>` (sans .env : sans l'option) lancé depuis le dossier de
 *     l'installation (chemins relatifs de la base SQLite et du stockage local) ; les variables du shell
 *     restent prioritaires sur le fichier .env ;
 *   - port : `--port`, sinon PORT (environnement, puis .env), sinon 3000 pour le serveur web ; `--port`,
 *     sinon WORKER_PORT, sinon 3001 pour un processus de travail, qui ne doit pas entrer en conflit avec le
 *     serveur web. Le port est essayé avant le lancement : déjà utilisé ou interdit, message clair et code 1
 *     (le serveur seul ne laisserait qu'une trace brute et le code 0 ; server/plugins/listen-error.ts) ;
 *   - SIGINT et SIGTERM transmis (POSIX) : arrêt propre (ffmpeg tué, tâche rendue à la file) ; code de
 *     sortie repris. Sous Windows, `child.kill` termine le processus brutalement (sans crochet `close` :
 *     tâche non rendue, essai compté) : rien n'est transmis. Le Ctrl+C de la console parvient de lui-même
 *     au processus enfant (même console), qui s'arrête proprement ; la CLI attend seulement sa fin.
 *   - base en retard sur la version installée : avertissement avec le nombre de migrations en attente et la commande à
 *     lancer, sans bloquer le démarrage. L'image Docker lance le serveur sans passer par la CLI et migre elle-même.
 * Avec NUXT_LOG_FORMAT=json, les lignes de la CLI sont au même format que celles du serveur qu'elle lance ; `--lang`
 * donne aussi la langue des messages du serveur (SURGE_MEDIA_LANG).
 * Pas de `VAR=x commande` dans les scripts : la syntaxe n'existe pas sous Windows.
 */

/** Entrée du serveur construit (`pnpm build` dans le dépôt, présente dans le paquet publié). */
export const SERVER_ENTRY = '.output/server/index.mjs'
export const DEFAULT_WEB_PORT = '3000'
export const DEFAULT_WORKER_PORT = '3001'

/**
 * Temps laissé à la base pour donner l'état de ses migrations avant le lancement du serveur (ms). Quelques
 * millisecondes suffisent d'ordinaire ; une base lente ou injoignable ne retarde pas plus le démarrage, et
 * l'avertissement s'affiche alors à sa réponse.
 */
const MIGRATIONS_WAIT_MS = 1_000

export type ServerRole = 'web' | 'worker'

export type Say = (level: LogLevel, event: string, msg: string, fields?: LogFields) => void

/** Écrit une ligne comme le serveur le fera ensuite : texte, ou JSON (NUXT_LOG_FORMAT). */
function createSay(format: string | undefined, role: ServerRole, version: string): Say {
  if (format?.trim().toLowerCase() !== 'json') return (level, _event, msg) => console[level](msg)
  return (level, event, msg, fields) => {
    const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout
    stream.write(`${jsonLogLine({ level, event, msg, fields }, { service: LOG_SERVICE, version, role })}\n`)
  }
}

export async function runServer(ctx: CliContext, role: ServerRole, args: { port?: string }): Promise<void> {
  const { t } = ctx
  const entry = join(ctx.packageDir, SERVER_ENTRY)
  const envFile = join(ctx.instanceDir, ENV_FILE)
  const env = readEnvFile(envFile)
  const say = createSay(process.env.NUXT_LOG_FORMAT || env.NUXT_LOG_FORMAT, role, packageVersion())
  if (!existsSync(entry)) {
    say('error', 'server.start.failed', t('error.buildMissing', { path: entry }))
    process.exit(1)
  }
  const variable = role === 'web' ? 'PORT' : 'WORKER_PORT'
  const value = args.port?.trim()
    || process.env[variable] || env[variable] || (role === 'web' ? DEFAULT_WEB_PORT : DEFAULT_WORKER_PORT)
  const port = parsePort(value)
  if (!port) {
    say('error', 'server.start.failed', t('error.invalidPort', { value }))
    process.exit(1)
  }
  await ensurePortAvailable(ctx, role, port, variable, env, say)

  // Sans pilote SQLite, le serveur démarrerait mais chaque accès à la base échouerait.
  const provider = process.env.DATABASE_PROVIDER || env.DATABASE_PROVIDER || 'sqlite'
  const driverError = provider === 'sqlite' ? sqliteDriverError(ctx.packageDir) : undefined
  if (driverError) {
    say('error', 'server.start.failed', t('error.sqliteDriver', { message: driverError }))
    process.exit(1)
  }

  say('info', 'server.starting', t(role === 'web' ? 'step.serverStarting' : 'step.workerStarting', { port }), { port })
  await Promise.race([warnPendingMigrations(ctx, { ...env, ...process.env }, say), sleep(MIGRATIONS_WAIT_MS)])
  const lang = langFromArgv(process.argv)
  // Option donnée seulement si le fichier existe : Node.js annoncerait son absence sur une ligne de texte.
  const child = spawn(process.execPath, [...(existsSync(envFile) ? [`--env-file=${envFile}`] : []), entry], {
    cwd: ctx.instanceDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: String(port),
      NITRO_PORT: String(port),
      ...(role === 'worker' ? { NUXT_SERVER_ROLE: 'worker' } : {}),
      ...(lang ? { SURGE_MEDIA_LANG: lang } : {}),
    },
  })
  const forward = (signal: NodeJS.Signals) => {
    // Windows : voir l'en-tête (le gestionnaire évite seulement que la CLI se termine avant l'enfant).
    if (process.platform === 'win32') return
    if (child.exitCode === null && child.signalCode === null) child.kill(signal)
  }
  process.on('SIGINT', forward)
  process.on('SIGTERM', forward)

  const code = await new Promise<number>((resolve) => {
    child.on('error', (error) => {
      say('error', 'server.start.failed', t('error.processFailed', { message: error.message }))
      resolve(1)
    })
    child.on('exit', (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0)))
  })
  process.off('SIGINT', forward)
  process.off('SIGTERM', forward)
  process.exit(code)
}

/**
 * Base sans toutes les migrations de la version installée : sans cet avertissement, /api/health répond 200 et seules
 * les erreurs Prisma du journal (P2022, colonne absente) expliquent l'échec de la connexion. Rien si la base est à
 * jour, si son état est illisible ou si sa configuration est invalide (le serveur la refuse lui-même). `env` : les
 * variables que recevra le serveur.
 */
export async function warnPendingMigrations(ctx: CliContext, env: Record<string, string | undefined>, say: Say): Promise<void> {
  let database: ReturnType<typeof readDatabaseEnv>
  try {
    database = readDatabaseEnv(env)
  }
  catch {
    return
  }
  const migrations = await readStartupMigrations({ ...database, packageDir: ctx.packageDir, instanceDir: ctx.instanceDir, serverEntry: SERVER_ENTRY })
  if (!migrations) return
  const failed = migrations.failed.length
  const pending = migrations.pending.length
  if (failed) say('warn', 'database.migrations.failed', ctx.t('diagnose.finding.migrationsFailed', { count: failed }), { count: failed })
  if (pending) {
    const key = database.provider === 'sqlite' ? 'warn.migrationsPendingSqlite' : 'warn.migrationsPending'
    say('warn', 'database.migrations.pending', ctx.t(key, { count: pending }), { count: pending })
  }
}

/**
 * Port déjà utilisé (autre application, ou SurgeMedia déjà lancé) ou interdit : message et code 1, avec le
 * prochain port libre et, pour le serveur web, un rappel si NUXT_SITE_URL contient ce port.
 */
async function ensurePortAvailable(
  ctx: CliContext,
  role: ServerRole,
  port: number,
  variable: string,
  env: Record<string, string | undefined>,
  say: Say,
): Promise<void> {
  const { t } = ctx
  const host = listenHost(env)
  const state = await checkPort(port, host)
  if (state === 'free' || state === 'unknown') return
  if (state === 'denied') {
    say('error', 'server.listen.port_denied', t('error.portDenied', { port }), { port })
    process.exit(1)
  }
  say('error', 'server.listen.port_busy', t('error.portBusy', { port, variable }), { port })
  const free = await findFreePort(port + 1, host)
  if (free) say('error', 'server.listen.port_busy', t('error.portFree', { port: free }), { freePort: free })
  const siteUrl = process.env.NUXT_SITE_URL || env.NUXT_SITE_URL
  if (role === 'web' && siteUrl && urlPort(siteUrl) === port) say('error', 'server.listen.port_busy', t('error.portSiteUrl', { url: siteUrl }), { port })
  process.exit(1)
}

function urlPort(url: string): number | undefined {
  try {
    return parsePort(new URL(url).port)
  }
  catch {
    return undefined
  }
}
