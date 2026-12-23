import { MASK, redactText } from './redact'

/**
 * Mise en forme des journaux (.claude/architecture-supervision.md § 3) : ligne JSON, description d'une erreur sans
 * donnée personnelle. Fonctions pures, communes au serveur (server/lib/log) et à la CLI (`surge-media start`).
 */

export const LOG_FORMATS = ['text', 'json'] as const
export type LogFormat = (typeof LOG_FORMATS)[number]

/** Du plus grave au plus bavard. */
export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export const LOG_LOCALES = ['fr', 'en'] as const
export type LogLocale = (typeof LOG_LOCALES)[number]

export const LOG_SERVICE = 'surge-media'

export type LogValue = string | number | boolean | null | undefined | readonly (string | number)[]
export type LogFields = Record<string, LogValue>

/** Processus qui écrit : ajouté à chaque ligne JSON. */
export interface LogIdentity {
  service: string
  version?: string
  role?: string
  instance?: string
  /** Trace en cours (noms de la convention OpenTelemetry pour les journaux hors OTLP). */
  trace_id?: string
  span_id?: string
}

/** Langue des messages : `SURGE_MEDIA_LANG`, comme la CLI et l'image Docker ; français par défaut. */
export function logLocale(value: string | undefined): LogLocale {
  return value?.trim().toLowerCase().startsWith('en') ? 'en' : 'fr'
}

// ─── Erreurs ─────────────────────────────────────────────────────────────────

export interface LoggedError {
  name: string
  code?: string
  statusCode?: number
  message: string
  stack?: string
  cause?: LoggedError
}

/** Erreur attendue (courrier refusé…) : nom, code et message suffisent, sans pile. Voir `withoutStack`. */
class ErrorSummary {
  constructor(readonly error: LoggedError) {}
}

const MAX_MESSAGE = 2048
const MAX_STACK = 8192
const MAX_CAUSES = 3
const CODE = /^[\w.-]{1,64}$/

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export function isPrismaError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null | undefined)?.name
  return typeof name === 'string' && name.startsWith('PrismaClient')
}

/**
 * Message de Prisma réduit à l'opération et à l'explication : le message complet recopie les valeurs passées à la
 * requête (erreur de validation, même avec `errorFormat: 'minimal'`) et, sinon, le code source voisin.
 */
export function prismaErrorMessage(message: string): string {
  const paragraphs = message.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)
  const last = paragraphs.findLastIndex(part => part.startsWith('{') || /invocation(?: in)?:?$|invocation in\b/m.test(part))
  if (last === -1) return message.trim()
  const operation = /Invalid `([\w.$]+)\(\)` invocation/.exec(message)?.[1]
  const reason = paragraphs.slice(last + 1).join(' ').replace(/\s+/g, ' ')
  return [operation && `${operation}()`, reason].filter(Boolean).join(': ') || 'Prisma error'
}

/** Description d'une erreur quelconque : message nettoyé, pile bornée, causes, sans ses autres propriétés. */
export function describeError(error: unknown, depth = 0): LoggedError {
  if (error instanceof ErrorSummary) return error.error
  if (typeof error !== 'object' || error === null) return { name: 'Error', message: truncate(redactText(String(error)), MAX_MESSAGE) }
  const source = error as Error & { code?: unknown, Code?: unknown, statusCode?: unknown, $metadata?: { httpStatusCode?: unknown }, errors?: unknown }
  // Exception enveloppée par h3 (`createError(erreur)`) : même pile, l'original porte le vrai nom et le code.
  if (source.cause instanceof Error && source.cause !== error && source.cause.stack === source.stack) return describeError(source.cause, depth)

  const nested = Array.isArray(source.errors) ? source.errors.filter(item => item instanceof Error) as Error[] : []
  let message = typeof source.message === 'string' ? source.message : ''
  if (isPrismaError(source)) message = prismaErrorMessage(message)
  // AggregateError (connexion refusée en IPv4 puis en IPv6) : son propre message est vide.
  if (!message && nested.length > 0) message = nested.slice(0, MAX_CAUSES).map(item => item.message).join(' ; ')
  message = truncate(redactText(message), MAX_MESSAGE)

  const described: LoggedError = { name: typeof source.name === 'string' && source.name ? source.name : 'Error', message }
  const code = source.code ?? source.Code
  if ((typeof code === 'string' || typeof code === 'number') && CODE.test(String(code))) described.code = String(code)
  const status = source.statusCode ?? source.$metadata?.httpStatusCode
  if (typeof status === 'number') described.statusCode = status
  // Appels seulement : la première partie d'une pile répète le message d'origine, non nettoyé.
  const frames = typeof source.stack === 'string' ? source.stack.split('\n').filter(line => /^\s+at /.test(line)) : []
  if (frames.length > 0) described.stack = truncate([`${described.name}: ${message}`, ...frames].join('\n'), MAX_STACK)
  if (source.cause !== undefined && source.cause !== null && source.cause !== error && depth < MAX_CAUSES) described.cause = describeError(source.cause, depth + 1)
  return described
}

/** Erreur dont la pile n'apprendrait rien à l'exploitant (serveur de courrier, stockage…). */
export function withoutStack(error: unknown): unknown {
  const { name, code, statusCode, message } = describeError(error)
  return new ErrorSummary({ name, message, ...(code && { code }), ...(statusCode && { statusCode }) })
}

/** Erreur au format texte : nom, code et message, puis la pile et les causes. */
export function errorText(error: LoggedError): string {
  const code = error.code && !error.message.includes(error.code) ? ` (${error.code})` : ''
  const frames = error.stack ? error.stack.split('\n').filter(line => /^\s+at /.test(line)) : []
  const cause = error.cause ? [`  [cause] ${errorText(error.cause)}`] : []
  return [`${error.name}${code}: ${error.message}`, ...frames, ...cause].join('\n')
}

// ─── Ligne JSON ──────────────────────────────────────────────────────────────

/** Champs jamais écrits en clair, même en cas d'oubli dans un appel. */
const SENSITIVE_FIELD = /passw|secret|token$|authorization|cookie|signature|^sig$|e-?mail$|^ip$/i
const RESERVED = new Set(['time', 'level', 'event', 'msg', 'service', 'version', 'role', 'instance', 'trace_id', 'span_id', 'error'])
const MAX_VALUE = 4096

export interface LogEntry {
  level: LogLevel
  event: string
  msg: string
  fields?: LogFields
  error?: unknown
}

/** Une ligne JSON par événement (sans fin de ligne) ; les clés réservées ne peuvent pas être remplacées par un champ. */
export function jsonLogLine(entry: LogEntry, identity: LogIdentity, time: Date = new Date()): string {
  const line: Record<string, unknown> = { time: time.toISOString(), level: entry.level, event: entry.event, msg: entry.msg, ...identity }
  for (const [name, value] of Object.entries(entry.fields ?? {})) {
    if (value === undefined || RESERVED.has(name)) continue
    line[name] = SENSITIVE_FIELD.test(name) ? MASK : typeof value === 'string' ? truncate(value, MAX_VALUE) : value
  }
  if (entry.error !== undefined && entry.error !== null) line.error = describeError(entry.error)
  return JSON.stringify(line)
}
