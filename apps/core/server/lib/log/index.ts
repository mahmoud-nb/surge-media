import {
  describeError,
  errorText,
  type LogEntry,
  type LogFields,
  type LogFormat,
  type LogIdentity,
  type LogLevel,
  type LogLocale,
  type LogValue,
  jsonLogLine,
  LOG_FORMATS,
  LOG_LEVELS,
  LOG_SERVICE,
} from '#shared/log'
import { contextSpan, keepCurrentTrace } from '../tracing/tracer'
import { en } from './messages/en'
import { fr } from './messages/fr'

export { withoutStack } from '#shared/log'

/**
 * Journal du serveur (.claude/architecture-supervision.md § 3) : `log.warn('video.job.failed', { jobId… }, error)`.
 *
 *   - le code d'événement est stable et en anglais ; le message vient du catalogue (messages/fr.ts, en.ts), dans la
 *     langue de SURGE_MEDIA_LANG ; les champs qu'il cite sont exigés par le typage ;
 *   - format texte (défaut) : `[surge-media] message`, comme avant la 0.5.0 ; format JSON (NUXT_LOG_FORMAT) : une
 *     ligne par événement avec ses champs ;
 *   - jamais d'adresse e-mail, d'adresse IP, d'adresse de requête complète ni de secret dans les champs : un
 *     identifiant (compte, média, tâche) suffit. L'erreur est nettoyée (shared/log.ts).
 *
 * Réglé par server/plugins/0.logging.ts ; sans réglage (tests), texte en français. `console.*` est interdit ailleurs
 * dans server/ (ESLint, `no-console`).
 */

export type LogEvent = keyof typeof fr

type Parameters<M extends string> = M extends `${string}{${infer P}}${infer Rest}` ? P | Parameters<Rest> : never

/** Champs cités par le message : obligatoires ; d'autres champs peuvent s'y ajouter (format JSON). */
export type LogArguments<E extends LogEvent> = [Parameters<(typeof fr)[E]>] extends [never]
  ? [fields?: LogFields, error?: unknown]
  : [fields: LogFields & Record<Parameters<(typeof fr)[E]>, LogValue>, error?: unknown]

export type LogFunction = <E extends LogEvent>(event: E, ...rest: LogArguments<E>) => void

export const LOG_REQUESTS = ['off', 'errors', 'all'] as const
export type LogRequests = (typeof LOG_REQUESTS)[number]

export interface LogSettings {
  format: LogFormat
  level: LogLevel
  requests: LogRequests
  locale: LogLocale
}

const settings: LogSettings = { format: 'text', level: 'info', requests: 'off', locale: 'fr' }
let identity: LogIdentity = { service: LOG_SERVICE }

export function logSettings(): Readonly<LogSettings> {
  return settings
}

export function configureLog(next: Partial<LogSettings>, owner: Partial<LogIdentity> = {}): void {
  Object.assign(settings, next)
  identity = { service: LOG_SERVICE, ...owner }
}

/** Variables NUXT_LOG_* → réglages valides (fonction pure, testée) ; valeur inconnue : défaut, avec un avertissement. */
export function resolveLogSettings(
  raw: { format?: unknown, level?: unknown, requests?: unknown } | undefined,
  warn: (fields: { name: string, value: string, allowed: string, fallback: string }) => void = () => {},
): Pick<LogSettings, 'format' | 'level' | 'requests'> {
  const choice = <T extends string>(value: unknown, allowed: readonly T[], fallback: T, name: string): T => {
    // destr transforme « off » en rien d'autre, mais un `false` écrit à la main doit rester « off ».
    const text = value === false ? 'off' : String(value ?? '').trim().toLowerCase()
    if (!text) return fallback
    if ((allowed as readonly string[]).includes(text)) return text as T
    warn({ name, value: text, allowed: allowed.join(', '), fallback })
    return fallback
  }
  return {
    format: choice(raw?.format, LOG_FORMATS, 'text', 'NUXT_LOG_FORMAT'),
    level: choice(raw?.level, LOG_LEVELS, 'info', 'NUXT_LOG_LEVEL'),
    requests: choice(raw?.requests, LOG_REQUESTS, 'off', 'NUXT_LOG_REQUESTS'),
  }
}

export function levelEnabled(level: LogLevel): boolean {
  return LOG_LEVELS.indexOf(level) <= LOG_LEVELS.indexOf(settings.level)
}

/** Message d'un événement dans la langue choisie, champs remplacés (un champ absent reste visible : `{nom}`). */
export function logMessage(event: LogEvent, fields: LogFields = {}, locale: LogLocale = settings.locale): string {
  const template: string = (locale === 'en' ? en : fr)[event]
  return template
    .replace(/\{(\w+)\}/g, (placeholder, name: string) => fields[name] === undefined ? placeholder : String(fields[name]))
    // Champ qui finit déjà par un point (« Erreur interne (EACCES). ») ou par des points de suspension.
    .replace(/([.…])\.$/, '$1')
}

/**
 * Ligne JSON sur la sortie du niveau : `error` et `warn` sur la sortie d'erreur, comme `console`. Écrite pendant une
 * requête ou une tâche tracée, elle en porte les identifiants.
 */
export function writeJson(entry: LogEntry): void {
  const stream = entry.level === 'error' || entry.level === 'warn' ? process.stderr : process.stdout
  const span = contextSpan()
  const owner = span ? { ...identity, trace_id: span.trace.traceId, span_id: span.spanId } : identity
  stream.write(`${jsonLogLine(entry, owner)}\n`)
}

function write(level: LogLevel, event: LogEvent, fields: LogFields | undefined, error: unknown): void {
  if (level === 'error') keepCurrentTrace()
  if (!levelEnabled(level)) return
  const msg = logMessage(event, fields)
  if (settings.format === 'json') {
    writeJson({ level, event, msg, fields, error })
    return
  }
  if (error === undefined || error === null) {
    console[level](`[surge-media] ${msg}`)
    return
  }
  const separator = settings.locale === 'en' ? ':' : ' :'
  console[level](`[surge-media] ${msg.replace(/\.$/, '')}${separator}`, errorText(describeError(error)))
}

export const log: Record<LogLevel, LogFunction> = {
  error: (event, ...[fields, error]) => write('error', event, fields, error),
  warn: (event, ...[fields, error]) => write('warn', event, fields, error),
  info: (event, ...[fields, error]) => write('info', event, fields, error),
  debug: (event, ...[fields, error]) => write('debug', event, fields, error),
}
