import { AsyncLocalStorage } from 'node:async_hooks'
import { randomFillSync } from 'node:crypto'

/**
 * Traceur (.claude/architecture-supervision.md § 4) : opérations (« spans ») d'une requête ou d'une tâche, gardées en
 * mémoire puis envoyées au format OTLP (exporter.ts). Écrit à la main, sans dépendance, comme `/metrics`.
 *
 *   - `withSpan(nom, attributs, fn)` mesure une étape **si** une trace est ouverte ; sinon `fn` est appelée telle
 *     quelle. Traces coupées (défaut) : aucun contexte n'est jamais ouvert, seul ce test reste ;
 *   - requête : la décision de garder la trace est prise à la fin (erreur, lenteur, tirage) ; tâche de fond : toujours ;
 *   - **jamais dans un attribut** : adresse IP, e-mail, nom de fichier, titre, adresse de requête, clé de stockage,
 *     valeur SQL, message d'erreur. Une erreur est décrite par son code (`error.type`).
 *
 * Module sans dépendance au serveur : utilisé par le journal (server/lib/log) pour relier ses lignes aux traces.
 */

export type AttributeValue = string | number | boolean
export type Attributes = Record<string, AttributeValue | undefined>

/** Valeurs de `SpanKind` dans OTLP. */
export const SPAN_KIND = { internal: 1, server: 2, client: 3, consumer: 5 } as const
export type SpanKind = (typeof SPAN_KIND)[keyof typeof SPAN_KIND]

/** Au-delà, les opérations d'une même requête ne sont plus gardées (action groupée sur des milliers de médias). */
export const MAX_SPANS_PER_TRACE = 1000

/**
 * Identifiants tirés à la première lecture : la plupart des requêtes ne sont ni gardées ni journalisées, et n'en ont
 * jamais besoin.
 */
export class Span {
  start = performance.now()
  end = 0
  failed = false
  #id: string | undefined

  constructor(
    readonly trace: Trace,
    public name: string,
    readonly kind: SpanKind,
    readonly attributes: Attributes,
    readonly parent?: { readonly spanId: string },
  ) {}

  get spanId(): string {
    return this.#id ??= randomHex(8)
  }

  set(attributes: Attributes): void {
    Object.assign(this.attributes, attributes)
  }

  /** Échec, décrit par son code seulement ; un refus attendu (4xx) garde son code sans être un échec. */
  fail(error: unknown): void {
    const { type, expected } = classifyError(error)
    this.attributes['error.type'] = type
    if (!expected) this.failed = true
  }
}

export class Trace {
  /** Heure (ms) à ajouter à `performance.now()` : prise à l'ouverture, l'horloge du système peut être corrigée ensuite. */
  readonly offset = Date.now() - performance.now()
  /** Opérations terminées, en attente de la décision. */
  readonly spans: Span[] = []
  dropped = 0
  /** Décision prise à la fermeture de l'opération racine ; null avant. */
  kept: boolean | null = null
  #id: string | undefined

  constructor(
    /** Gardée quoi qu'il arrive : erreur journalisée, tâche de fond. */
    public forced: boolean,
    /** Tirée au sort à l'ouverture, ou retenue par l'appelant. */
    readonly drawn: boolean,
    traceId?: string,
  ) {
    this.#id = traceId
  }

  get traceId(): string {
    return this.#id ??= randomHex(16)
  }
}

type Sink = (spans: Span[]) => void

let sink: Sink | null = null
const storage = new AsyncLocalStorage<Span | undefined>()

/** Met le traceur en service (server/plugins/0.tracing.ts) ou l'arrête (`null`). */
export function installTracer(target: Sink | null): void {
  sink = target
}

export function tracingActive(): boolean {
  return sink !== null
}

/** Opération en cours, ouverte ou non : identifiants pour le journal. */
export function contextSpan(): Span | undefined {
  return storage.getStore()
}

/**
 * Opération sous laquelle une étape peut être ajoutée. Rien une fois la réponse terminée : une minuterie ou un travail
 * lancé par une requête garde son contexte, et remplirait sans fin une trace déjà envoyée.
 */
export function currentSpan(): Span | undefined {
  const span = storage.getStore()
  return span && span.trace.kept === null ? span : undefined
}

export function runInSpan<T>(span: Span | undefined, fn: () => T): T {
  return span ? storage.run(span, fn) : fn()
}

/** Exécute hors de toute trace : travail de fond réveillé par une requête, écriture d'avancement. */
export function detached<T>(fn: () => T): T {
  return storage.getStore() ? storage.run(undefined, fn) : fn()
}

/** Une erreur journalisée garde la trace en cours, pour que l'identifiant écrit dans le journal mène quelque part. */
export function keepCurrentTrace(): void {
  const span = storage.getStore()
  if (span) span.trace.forced = true
}

// ─── Opérations ──────────────────────────────────────────────────────────────

export interface TraceOptions {
  kind?: SpanKind
  /** Trace de l'appelant (`traceparent` accepté). */
  parent?: { traceId: string, spanId: string }
  drawn?: boolean
  forced?: boolean
  /** Début réel (`performance.now()`), pour une trace ouverte après coup. */
  startedAt?: number
}

/** Ouvre une trace ; l'appelant la termine avec `endTrace`. */
export function startTrace(name: string, attributes: Attributes, options: TraceOptions = {}): Span {
  const trace = new Trace(options.forced ?? false, options.drawn ?? false, options.parent?.traceId)
  const span = new Span(trace, name, options.kind ?? SPAN_KIND.internal, attributes, options.parent)
  if (options.startedAt !== undefined) span.start = options.startedAt
  return span
}

/** Ferme la trace ; `describe` complète l'opération racine, seulement si la trace est gardée. */
export function endTrace(root: Span, keep = false, describe?: () => void): void {
  const { trace } = root
  if (trace.kept !== null) return
  root.end = performance.now()
  trace.kept = keep || trace.forced || trace.drawn
  if (!trace.kept) {
    trace.spans.length = 0
    return
  }
  describe?.()
  if (trace.dropped > 0) root.attributes['surgemedia.dropped_spans'] = trace.dropped
  trace.spans.push(root)
  sink?.(trace.spans.splice(0))
}

export function startSpan(name: string, attributes: Attributes, parent: Span, kind: SpanKind = SPAN_KIND.internal): Span {
  return new Span(parent.trace, name, kind, attributes, parent)
}

export function endSpan(span: Span): void {
  const { trace } = span
  span.end = performance.now()
  // Étape commencée avant la fin de la réponse et terminée après.
  if (trace.kept !== null) {
    if (trace.kept) sink?.([span])
    return
  }
  // Une place reste pour l'opération racine.
  if (trace.spans.length < MAX_SPANS_PER_TRACE - 1) trace.spans.push(span)
  else trace.dropped++
}

/** Mesure une étape de la trace en cours ; sans trace, appelle seulement `fn`. */
export function withSpan<T>(name: string, attributes: Attributes, fn: (span?: Span) => Promise<T>, kind?: SpanKind): Promise<T> {
  const parent = currentSpan()
  return parent ? measured(startSpan(name, attributes, parent, kind), fn, endSpan) : fn()
}

/** Trace d'une tâche de fond (vidéo, webhook) : toujours une trace à part, toujours gardée. */
export function withTrace<T>(name: string, attributes: Attributes, fn: (span?: Span) => Promise<T>, kind?: SpanKind): Promise<T> {
  if (!sink) return fn()
  return measured(startTrace(name, attributes, { kind, forced: true }), fn, span => endTrace(span))
}

async function measured<T>(span: Span, fn: (span: Span) => Promise<T>, end: (span: Span) => void): Promise<T> {
  try {
    // `await` à l'intérieur : une requête Prisma ne part qu'à la lecture de sa promesse, qui doit avoir lieu dans l'étape.
    return await storage.run(span, async () => await fn(span))
  }
  catch (error) {
    span.fail(error)
    throw error
  }
  finally {
    end(span)
  }
}

// ─── Erreurs, contexte reçu ──────────────────────────────────────────────────

const ERROR_TYPE = /^[\w.-]{1,64}$/

/** Code d'une erreur : code métier de l'API, code système ou de Prisma, sinon nom de la classe. Jamais son message. */
export function classifyError(error: unknown): { type: string, expected: boolean } {
  const source = (typeof error === 'object' && error !== null ? error : {}) as { name?: unknown, code?: unknown, statusCode?: unknown, data?: { code?: unknown } }
  const type = [source.data?.code, source.code, source.name].find(value => typeof value === 'string' && ERROR_TYPE.test(value)) as string | undefined
  const status = source.statusCode
  return { type: type ?? 'Error', expected: typeof status === 'number' && status < 500 }
}

export interface ParentContext {
  traceId: string
  spanId: string
  sampled: boolean
}

/** En-tête `traceparent` (W3C Trace Context) ; null s'il est absent ou invalide. */
export function parseTraceparent(header: string | undefined): ParentContext | null {
  const match = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/.exec(header?.trim() ?? '')
  if (!match) return null
  const [, version, traceId, spanId, flags, rest] = match
  // Version ff interdite ; la version 00 n'a pas de suite, une version future peut en avoir une.
  if (version === 'ff' || (version === '00' && rest)) return null
  if (/^0+$/.test(traceId!) || /^0+$/.test(spanId!)) return null
  return { traceId: traceId!, spanId: spanId!, sampled: (Number.parseInt(flags!, 16) & 1) === 1 }
}

// ─── Identifiants ────────────────────────────────────────────────────────────

const pool = Buffer.alloc(4096)
let position = pool.length

/** Identifiant aléatoire en hexadécimal ; octets tirés par blocs (un appel système pour 256 traces). */
function randomHex(bytes: number): string {
  if (position + bytes > pool.length) {
    randomFillSync(pool)
    position = 0
  }
  const id = pool.toString('hex', position, position + bytes)
  position += bytes
  return id
}
