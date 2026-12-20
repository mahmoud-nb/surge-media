import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { parseRetryAfter, type WebhookDeliveryError } from '#shared/utils/webhooks'
import { type AddressPolicy, addressAllowed, guardedLookup, urlHost } from './network'

/**
 * Envoi d'un message à une destination (.claude/architecture-webhooks.md § 7.2, WH12, WH13) : `POST`, délai total de
 * 15 s, aucune redirection suivie, aucune connexion réutilisée (chaque envoi résout et contrôle l'adresse), réponse
 * lue sur 4 Kio au plus et gardée sur 191 caractères. Ne lève jamais : renvoie le résultat de l'essai.
 */

export const WEBHOOK_TIMEOUT_MS = 15_000
const RESPONSE_READ_BYTES = 4096
const RESPONSE_KEEP_CHARS = 191
export const WEBHOOK_USER_AGENT = 'SurgeMedia-Webhooks'

export interface WebhookRequest {
  url: string
  body: string
  headers: Record<string, string>
  policy: AddressPolicy
  timeoutMs?: number
  /** Résolution des noms (tests) ; défaut : `dns.lookup`. */
  resolve?: Parameters<typeof guardedLookup>[2]
}

export interface WebhookAttemptResult {
  ok: boolean
  /** Code HTTP reçu ; null sans réponse. */
  status: number | null
  durationMs: number
  error: WebhookDeliveryError | null
  /** Début de la réponse, caractères de contrôle retirés (191 au plus) ; null sans corps. */
  response: string | null
  /** `Retry-After` reçu (ms), pour 429 / 502 / 503 / 504. */
  retryAfterMs: number | null
}

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_REVOKED',
  'ERR_SSL_WRONG_VERSION_NUMBER', 'EPROTO',
])

/** Classement d'une erreur réseau. */
export function classifyNetworkError(error: unknown): WebhookDeliveryError {
  const code = (error as { code?: string } | null)?.code ?? ''
  if (code === 'ESURGEFORBIDDEN') return 'forbidden_address'
  if (code === 'ESURGETIMEOUT') return 'timeout'
  if (TLS_CODES.has(code) || code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL')) return 'tls'
  return 'connection'
}

/** Début lisible d'une réponse : UTF-8, caractères de contrôle remplacés par des espaces, 191 caractères au plus. */
export function responseExcerpt(bytes: Buffer): string | null {
  // eslint-disable-next-line no-control-regex
  const text = bytes.toString('utf8').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()
  return text ? text.slice(0, RESPONSE_KEEP_CHARS) : null
}

const RETRY_AFTER_STATUSES = new Set([429, 502, 503, 504])

export function sendWebhook(input: WebhookRequest): Promise<WebhookAttemptResult> {
  const started = Date.now()
  const elapsed = () => Date.now() - started
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: Omit<WebhookAttemptResult, 'durationMs'>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ...result, durationMs: elapsed() })
    }
    const fail = (error: WebhookDeliveryError) => finish({ ok: false, status: null, error, response: null, retryAfterMs: null })

    let url: URL
    try {
      url = new URL(input.url)
    }
    catch {
      return resolve({ ok: false, status: null, error: 'connection', response: null, retryAfterMs: null, durationMs: 0 })
    }
    const insecure = url.protocol === 'http:'
    const host = urlHost(url)
    // Adresse IP écrite dans l'URL : Node ne passe pas par `lookup`, contrôle ici.
    if (isIP(host) && !addressAllowed(host, input.policy, insecure)) {
      return resolve({ ok: false, status: null, error: 'forbidden_address', response: null, retryAfterMs: null, durationMs: 0 })
    }

    const body = Buffer.from(input.body)
    const request = (insecure ? httpRequest : httpsRequest)(url, {
      method: 'POST',
      agent: false,
      lookup: guardedLookup(input.policy, insecure, input.resolve) as never,
      headers: {
        ...input.headers,
        'content-type': 'application/json',
        'content-length': String(body.length),
        'user-agent': WEBHOOK_USER_AGENT,
      },
    })
    const timer = setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { code: 'ESURGETIMEOUT' })), input.timeoutMs ?? WEBHOOK_TIMEOUT_MS)

    request.on('error', error => fail(classifyNetworkError(error)))
    request.on('response', (response: IncomingMessage) => {
      const status = response.statusCode ?? 0
      const chunks: Buffer[] = []
      let size = 0
      const done = () => {
        const excerpt = responseExcerpt(Buffer.concat(chunks).subarray(0, RESPONSE_READ_BYTES))
        const ok = status >= 200 && status < 300
        const error: WebhookDeliveryError | null = ok ? null : status >= 300 && status < 400 ? 'redirect' : 'http_status'
        const retryAfterMs = RETRY_AFTER_STATUSES.has(status) ? parseRetryAfter(response.headers['retry-after'] as string | undefined, Date.now()) : null
        finish({ ok, status, error, response: excerpt, retryAfterMs })
        response.destroy()
      }
      response.on('data', (chunk: Buffer) => {
        if (size >= RESPONSE_READ_BYTES) return
        chunks.push(chunk)
        size += chunk.length
        if (size >= RESPONSE_READ_BYTES) done()
      })
      response.on('end', done)
      response.on('error', done)
    })
    request.end(body)
  })
}
