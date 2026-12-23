import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { parseRetryAfter } from '#shared/utils/webhooks'
import type { LogFunction } from '../log'
import { rejectedSpans, tracePayload } from './otlp'
import type { Attributes, Span } from './tracer'

/**
 * Envoi des traces par lots (§ 4.5) : 512 opérations ou toutes les 5 s, un envoi à la fois. Une requête n'attend jamais :
 * file pleine (4 096 opérations) ou collecteur en panne, les opérations sont abandonnées et comptées. Nouvel essai
 * après une erreur passagère (429, 502, 503, 504, réseau), délai doublé à chaque fois ou `Retry-After`. Un seul
 * avertissement par quart d'heure. Aucune redirection suivie (l'en-tête d'autorisation partirait ailleurs), réponse lue
 * sur 64 Kio au plus.
 */

export const BATCH_SIZE = 512
export const MAX_QUEUE = 4096
export const FLUSH_MS = 5_000
export const MAX_ATTEMPTS = 5
const RETRY_BASE_MS = 5_000
const RETRY_MAX_MS = 60_000
const WARN_EVERY_MS = 15 * 60_000
const MAX_RESPONSE_BYTES = 64 * 1024
const RETRYABLE = new Set([429, 502, 503, 504])

const compress = promisify(gzip)

export interface ExporterOptions {
  url: string
  headers: Record<string, string>
  resource: Attributes
  version?: string
  timeoutMs: number
  gzip: boolean
  warn: LogFunction
}

export interface ExporterStatus {
  /** Opérations acceptées par le collecteur depuis le démarrage. */
  sent: number
  /** Opérations abandonnées : file pleine, refus, essais épuisés. */
  dropped: number
  queued: number
  lastSuccessAt: number | null
  lastError: { at: number, reason: string } | null
}

export interface Exporter {
  enqueue: (spans: Span[]) => void
  /** Dernier envoi à l'arrêt, `timeoutMs` au plus ; rien n'est accepté ensuite. */
  stop: (timeoutMs: number) => Promise<void>
  status: () => ExporterStatus
}

type Outcome = { ok: true, rejected: number } | { ok: false, reason: string, retry: boolean, retryAfterMs: number | null }

export function createExporter(options: ExporterOptions): Exporter {
  let queue: Span[] = []
  /** Lot en cours d'envoi, gardé pour un nouvel essai. */
  let batch: { spans: Span[], attempts: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let sending: Promise<void> | null = null
  let stopped = false
  let warnedAt = Number.NEGATIVE_INFINITY
  let lost = 0
  const status = { sent: 0, dropped: 0, lastSuccessAt: null as number | null, lastError: null as ExporterStatus['lastError'] }
  const stopping = new AbortController()

  /** `replace` : délai d'un nouvel essai, qui passe avant celui de l'envoi périodique. */
  function schedule(delay: number, replace = false): void {
    if (stopped || (timer && !replace)) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void pump()
    }, delay)
    timer.unref()
  }

  function drop(count: number, reason: string): void {
    status.dropped += count
    lost += count
    status.lastError = { at: Date.now(), reason }
    if (performance.now() - warnedAt < WARN_EVERY_MS) return
    warnedAt = performance.now()
    options.warn('tracing.spans.dropped', { count: lost, reason })
    lost = 0
  }

  async function send(spans: readonly Span[], signal: AbortSignal): Promise<Outcome> {
    try {
      const text = tracePayload(spans, options.resource, options.version)
      const body = options.gzip ? new Uint8Array(await compress(text)) : text
      const response = await fetch(options.url, {
        method: 'POST',
        headers: { ...options.headers, 'content-type': 'application/json', ...(options.gzip && { 'content-encoding': 'gzip' }) },
        body,
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs)]),
      })
      const answer = await readBounded(response)
      if (response.ok) return { ok: true, rejected: rejectedSpans(answer) }
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after') ?? undefined, Date.now())
      return { ok: false, reason: `HTTP ${response.status}`, retry: RETRYABLE.has(response.status), retryAfterMs }
    }
    catch (error) {
      return { ok: false, reason: networkReason(error), retry: true, retryAfterMs: null }
    }
  }

  /** Envoie ce qui attend ; `final` : tout, sans nouvel essai. */
  async function drain(final: boolean): Promise<void> {
    for (;;) {
      if (!batch) {
        if (queue.length === 0) return
        batch = { spans: queue.slice(0, BATCH_SIZE), attempts: 0 }
        queue = queue.slice(BATCH_SIZE)
      }
      const { spans } = batch
      const outcome = await send(spans, stopping.signal)
      if (outcome.ok) {
        batch = null
        status.sent += spans.length - outcome.rejected
        status.lastSuccessAt = Date.now()
        if (outcome.rejected > 0) drop(outcome.rejected, 'rejected')
      }
      else if (outcome.retry && !final && !stopped && ++batch.attempts < MAX_ATTEMPTS) {
        status.lastError = { at: Date.now(), reason: outcome.reason }
        const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (batch.attempts - 1))
        // Un quart d'aléa : plusieurs processus ne reviennent pas ensemble sur un collecteur qui redémarre.
        return schedule(outcome.retryAfterMs === null ? backoff * (0.75 + Math.random() / 4) : Math.min(outcome.retryAfterMs, RETRY_MAX_MS), true)
      }
      else {
        batch = null
        drop(spans.length, outcome.reason)
      }
      // Lot incomplet : attendre le prochain délai plutôt que d'enchaîner de petits envois.
      if (!final && queue.length < BATCH_SIZE) {
        if (queue.length > 0) schedule(FLUSH_MS)
        return
      }
    }
  }

  function pump(final = false): Promise<void> {
    sending ??= drain(final).finally(() => {
      sending = null
    })
    return sending
  }

  return {
    enqueue(spans) {
      if (stopped) return
      if (queue.length + spans.length > MAX_QUEUE) {
        drop(spans.length, 'queue_full')
        return
      }
      for (const span of spans) queue.push(span)
      // `batch` : envoi en cours, ou nouvel essai déjà programmé.
      if (queue.length >= BATCH_SIZE && !batch) void pump()
      else schedule(FLUSH_MS)
    },

    async stop(timeoutMs) {
      if (stopped) return
      stopped = true
      if (timer) clearTimeout(timer)
      timer = null
      const deadline = setTimeout(() => stopping.abort(), timeoutMs)
      // Envoi déjà parti d'abord, puis le reste ; le délai interrompt les deux.
      await sending
      await pump(true)
      clearTimeout(deadline)
    },

    status: () => ({ ...status, queued: queue.length + (batch?.spans.length ?? 0) }),
  }
}

async function readBounded(response: Response): Promise<string> {
  const chunks: Uint8Array[] = []
  let size = 0
  // Quitter la boucle annule le reste du corps.
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk)
    size += chunk.length
    if (size >= MAX_RESPONSE_BYTES) break
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Cause d'un échec sans réponse : code réseau (`ECONNREFUSED`), jamais l'adresse. */
function networkReason(error: unknown): string {
  const { name, cause } = (error ?? {}) as { name?: string, cause?: { code?: string, errors?: { code?: string }[] } }
  if (name === 'TimeoutError') return 'timeout'
  if (name === 'AbortError') return 'stopped'
  return cause?.code ?? cause?.errors?.[0]?.code ?? 'network'
}
