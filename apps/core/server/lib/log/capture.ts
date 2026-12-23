import { format } from 'node:util'
import { describeError, errorText, isPrismaError, type LogLevel } from '#shared/log'
import { redactText } from '#shared/redact'
import { levelEnabled, logSettings, writeJson } from './index'

/**
 * Lignes que SurgeMedia n'écrit pas lui-même : Nitro (« Listening on… », erreurs inattendues), h3, Nuxt,
 * bibliothèques. `console` est remplacé dans le serveur construit (server/plugins/0.logging.ts), pas en développement :
 *
 *   - format JSON : chaque appel devient une ligne `event: "console"`, sinon une seule ligne de texte (ou une pile sur
 *     vingt lignes) casserait la lecture par un collecteur ; avertissements de Node.js compris ;
 *   - dans les deux formats : une erreur déjà écrite par `log` (`markReported`) n'est pas répétée. Nitro écrit une
 *     erreur inattendue avec l'adresse complète de la requête, donc la signature d'un lien privé
 *     (server/lib/http/error-handler.ts) ; et une erreur de Prisma perd les valeurs de la requête.
 */

const METHODS = { error: 'error', warn: 'warn', log: 'info', info: 'info', debug: 'debug', trace: 'debug' } as const satisfies Record<string, LogLevel>
type ConsoleMethod = keyof typeof METHODS

const reported = new WeakSet<object>()

/** Erreur déjà journalisée : les lignes de Nitro, de h3 ou de Nuxt qui la citent sont ignorées. */
export function markReported(error: unknown): void {
  if (typeof error === 'object' && error !== null) reported.add(error)
}

function isReported(value: unknown): boolean {
  return typeof value === 'object' && value !== null && reported.has(value)
}

function captured(level: LogLevel, args: unknown[]): void {
  const error = args.find(arg => arg instanceof Error)
  const texts = args.filter(arg => arg !== error)
  const msg = redactText(format(...texts)).trim() || (error ? describeError(error).message : '')
  writeJson({ level, event: 'console', msg, error })
}

/** Remplace `console` ; rend de quoi le remettre en place (tests). */
export function captureConsole(target: Pick<Console, ConsoleMethod> = console): () => void {
  const originals = {} as Record<ConsoleMethod, (...args: unknown[]) => void>
  for (const method of Object.keys(METHODS) as ConsoleMethod[]) {
    const level = METHODS[method]
    const original = target[method].bind(target)
    originals[method] = target[method]
    target[method] = (...args: unknown[]) => {
      if (args.some(isReported) || !levelEnabled(level)) return
      if (logSettings().format === 'json') captured(level, args)
      else original(...args.map(arg => isPrismaError(arg) ? errorText(describeError(arg)) : arg))
    }
  }
  return () => Object.assign(target, originals)
}

/** Avertissements de Node.js (obsolescence, fuite d'écouteurs) en JSON, à la place de ses lignes de texte. */
export function captureProcessWarnings(): void {
  process.removeAllListeners('warning')
  process.on('warning', (warning) => {
    if (levelEnabled('warn')) writeJson({ level: 'warn', event: 'process.warning', msg: redactText(warning.message), error: warning })
  })
}
