/**
 * Webhooks de SurgeMedia (format Standard Webhooks 1.0) : types des messages et vérification de leur signature côté
 * serveur. `verifyWebhook` est exporté par `@surge-media/client/server` ; les types le sont aussi par l'entrée principale.
 *
 *   import { verifyWebhook } from '@surge-media/client/server'
 *   const event = await verifyWebhook({ body: await request.text(), headers: request.headers, secret })
 *
 * WebCrypto seulement (Node 18+, Bun, Deno, Vercel, Cloudflare Workers) : aucune dépendance.
 */
import type { Media, MediaKind, Poster, ProcessingError, TextTrack } from './types'

// ─── Types des messages ──────────────────────────────────────────────────────

/**
 * Auteur d'un événement : personne de l'administration, identifiant d'API (clé, jeton personnel, ou clé qui a émis
 * un jeton délégué, avec son `subject`) ou serveur lui-même. Sert à ignorer ses propres écritures (boucles).
 */
export type WebhookActor
  = | { type: 'user', id: string }
    | { type: 'credential', id: string, subject?: string }
    | { type: 'system' }

/**
 * Média d'un message : celui de l'API v1 (vu par une clé secrète) **sans aucun lien signé**. Pour un média privé,
 * `url`, `sources`, `streaming`, `previewUrl`, `urlTemplate`, `poster.url`, `textTracks[].url` et `urlExpiresAt` sont
 * vides : relire le média par l'API pour obtenir des liens.
 */
export type WebhookMedia = Omit<Media, 'url' | 'poster' | 'textTracks'> & {
  url: string | null
  poster: (Omit<Poster, 'url'> & { url: string | null }) | null
  textTracks: (Omit<TextTrack, 'url'> & { url: string | null })[]
}

/** Média qui a quitté le projet (`media.deleted`) : quelques champs seulement. */
export interface WebhookDeletedMedia {
  id: string
  kind: MediaKind
  version: number
  sourceRef: string | null
  deletedAt: string
}

/** Champs signalés par `media.updated` (`data.changes`) ; d'autres valeurs pourront s'ajouter. */
export type WebhookMediaChange = 'file' | 'poster' | 'focalPoint' | 'visibility' | 'folder' | 'tags' | 'title' | 'altText' | 'tracks'

interface WebhookMessage<T extends string, D> {
  type: T
  /** Date de l'événement (ISO 8601), la même à chaque essai. */
  timestamp: string
  data: D
}

interface MediaEventData {
  projectId: string
  actor: WebhookActor
  media: WebhookMedia
}

/** Nouveau média : envoi (administration, API, import), copie d'un autre média, ou arrivée depuis un autre projet. */
export type MediaCreatedEvent = WebhookMessage<'media.created', MediaEventData & { origin: 'upload' | 'duplicate' | 'move' }>
/** Média modifié : un message par modification, avec les champs changés. */
export type MediaUpdatedEvent = WebhookMessage<'media.updated', MediaEventData & { changes: WebhookMediaChange[] }>
/** Média mis à la corbeille : plus servi, mais restaurable. */
export type MediaTrashedEvent = WebhookMessage<'media.trashed', MediaEventData>
/** Média sorti de la corbeille. */
export type MediaRestoredEvent = WebhookMessage<'media.restored', MediaEventData>
/** Média sorti du projet : supprimé définitivement (`purged`) ou déplacé vers un autre projet (`moved`). */
export type MediaDeletedEvent = WebhookMessage<'media.deleted', { projectId: string, actor: WebhookActor, reason: 'purged' | 'moved', media: WebhookDeletedMedia }>
/** Traitement d'une vidéo terminé : rendus, affiche et streaming prêts. */
export type MediaProcessingCompletedEvent = WebhookMessage<'media.processing.completed', MediaEventData>
/** Traitement d'une vidéo en échec définitif. */
export type MediaProcessingFailedEvent = WebhookMessage<'media.processing.failed', MediaEventData & { error: { code: ProcessingError, detail: string | null } }>
/** Message d'essai (« Envoyer un test » dans l'administration). */
export type WebhookTestEvent = WebhookMessage<'webhook.test', { projectId: string, endpointId: string, actor: WebhookActor }>

/**
 * Message reçu, union discriminée sur `type`. Une destination abonnée à « Tous les événements » recevra aussi les
 * types ajoutés par les versions suivantes : ignorez un `type` inconnu (répondez quand même `2xx`).
 */
export type SurgeWebhookEvent
  = | MediaCreatedEvent
    | MediaUpdatedEvent
    | MediaTrashedEvent
    | MediaRestoredEvent
    | MediaDeletedEvent
    | MediaProcessingCompletedEvent
    | MediaProcessingFailedEvent
    | WebhookTestEvent

export type SurgeWebhookEventType = SurgeWebhookEvent['type']

// ─── Webhook d'exploitation ──────────────────────────────────────────────────

/** Conditions surveillées par le serveur (`data.alert.code`) ; d'autres valeurs pourront s'ajouter. */
export type OpsAlertCode
  = | 'disk.low'
    | 'storage.unreachable'
    | 'database.unreachable'
    | 'database.pressure'
    | 'video.stuck'
    | 'video.failures'
    | 'webhooks.backlog'
    | 'http.errors'
    | 'license.expiring'

interface OpsMessageData {
  /** Origine de l'installation (`NUXT_SITE_URL`) ; null si elle n'est pas définie. */
  site: string | null
  /** Phrase prête à recopier dans une messagerie. */
  message: { en: string, fr: string }
}

interface OpsAlertEventData extends OpsMessageData {
  alert: {
    /** Identifiant de l'alerte, le même à l'ouverture, aux rappels et à la résolution. */
    id: string
    code: OpsAlertCode
    openedAt: string
    resolvedAt: string | null
    /** Mesures du dernier constat (octets, nombres, dates), propres à chaque condition. */
    details: Record<string, string | number | null | readonly string[]>
  }
  /** Rappel d'une alerte encore ouverte, déjà signalée. */
  reminder: boolean
}

/** Alerte ouverte, ou rappelée (`data.reminder`). */
export type OpsAlertOpenedEvent = WebhookMessage<'ops.alert.opened', OpsAlertEventData>
/** Alerte résolue. */
export type OpsAlertResolvedEvent = WebhookMessage<'ops.alert.resolved', OpsAlertEventData>
/** Message d'essai (Réglages › Supervision). */
export type OpsAlertTestEvent = WebhookMessage<'ops.alert.test', OpsMessageData>

/**
 * Message du webhook d'exploitation (`NUXT_ALERTS_WEBHOOK_URL`), distinct des webhooks de projet :
 * `verifyWebhook<SurgeOpsEvent>({ body, headers, secret })`. Ignorez un `type` inconnu.
 */
export type SurgeOpsEvent = OpsAlertOpenedEvent | OpsAlertResolvedEvent | OpsAlertTestEvent

// ─── Vérification ────────────────────────────────────────────────────────────

/** Raison d'un refus : en-têtes absents, horodatage hors de la fenêtre, signature fausse, corps illisible. */
export type WebhookVerificationErrorCode = 'missing-headers' | 'timestamp' | 'signature' | 'payload'

/** Message refusé par `verifyWebhook` : répondez `400` (ou `401`), sans traiter le message. */
export class WebhookVerificationError extends Error {
  override readonly name = 'WebhookVerificationError'
  readonly code: WebhookVerificationErrorCode

  constructor(code: WebhookVerificationErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

/** En-têtes de la requête : `Headers` (fetch, Next.js, Hono…) ou objet (Node `IncomingHttpHeaders`, Express). */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>

export interface VerifyWebhookOptions {
  /**
   * Corps **brut** de la requête, tel que reçu (`await request.text()`, `express.raw()`…) : jamais un objet relu
   * puis resérialisé, dont les octets différeraient de ceux signés.
   */
  body: string | Uint8Array | ArrayBuffer
  headers: WebhookHeaders
  /** Secret de la destination (`whsec_…`), ou plusieurs (une seule signature doit correspondre). */
  secret: string | readonly string[]
  /** Écart accepté entre `webhook-timestamp` et l'horloge locale, en secondes : 300 (5 min) par défaut. */
  tolerance?: number
  /** Heure de référence en millisecondes (tests) ; `Date.now()` par défaut. */
  now?: number
}

const SECRET_PREFIX = 'whsec_'
const DEFAULT_TOLERANCE = 300
const encoder = new TextEncoder()

function inBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
}

function header(headers: WebhookHeaders, name: string): string | null {
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name)
  const record = headers as Record<string, string | string[] | undefined>
  const key = Object.keys(record).find(candidate => candidate.toLowerCase() === name)
  const value = key === undefined ? undefined : record[key]
  return (Array.isArray(value) ? value[0] : value) ?? null
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value)
    return Uint8Array.from(binary, char => char.charCodeAt(0))
  }
  catch {
    return null
  }
}

function bodyBytes(body: VerifyWebhookOptions['body']): Uint8Array {
  if (typeof body === 'string') return encoder.encode(body)
  return body instanceof Uint8Array ? body : new Uint8Array(body)
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  const bytes = decodeBase64(secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret)
  if (!bytes || bytes.length === 0) throw new TypeError('verifyWebhook: the secret is not a valid whsec_ secret.')
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
}

/**
 * Vérifie un webhook de SurgeMedia et renvoie l'événement typé. Contrôle la présence des en-têtes `webhook-id`,
 * `webhook-timestamp` et `webhook-signature`, l'écart de l'horodatage (`tolerance`), puis chaque signature `v1`
 * (comparaison à temps constant de WebCrypto) avec chaque secret. Lève `WebhookVerificationError` (`code`) si le message
 * est refusé, `TypeError` si le secret est mal formé. Le format est celui de Standard Webhooks : ses bibliothèques
 * officielles vérifient aussi ces messages.
 *
 * Le type renvoyé est celui des webhooks de projet ; pour le webhook d'exploitation, `verifyWebhook<SurgeOpsEvent>(…)`.
 */
export async function verifyWebhook<T extends SurgeWebhookEvent | SurgeOpsEvent = SurgeWebhookEvent>(options: VerifyWebhookOptions): Promise<T> {
  if (inBrowser()) throw new TypeError('verifyWebhook must run on your server: never send a webhook secret to a browser.')
  const secrets = typeof options.secret === 'string' ? [options.secret] : [...options.secret]
  if (secrets.length === 0 || secrets.some(secret => !secret)) throw new TypeError('verifyWebhook: secret is required.')

  const id = header(options.headers, 'webhook-id')
  const timestamp = header(options.headers, 'webhook-timestamp')
  const signature = header(options.headers, 'webhook-signature')
  if (!id || !timestamp || !signature) {
    throw new WebhookVerificationError('missing-headers', 'Missing webhook-id, webhook-timestamp or webhook-signature header.')
  }

  const seconds = /^\d{1,15}$/.test(timestamp) ? Number(timestamp) : Number.NaN
  const now = Math.floor((options.now ?? Date.now()) / 1000)
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE
  if (!Number.isFinite(seconds) || Math.abs(now - seconds) > tolerance) {
    throw new WebhookVerificationError('timestamp', 'The webhook timestamp is outside the accepted window: check the server clock, or a replayed message.')
  }

  const body = bodyBytes(options.body)
  const prefix = encoder.encode(`${id}.${timestamp}.`)
  const signed = new Uint8Array(prefix.length + body.length)
  signed.set(prefix)
  signed.set(body, prefix.length)
  const candidates = signature.split(' ')
    .filter(value => value.startsWith('v1,'))
    .map(value => decodeBase64(value.slice(3)))
    .filter((value): value is Uint8Array<ArrayBuffer> => value !== null && value.length === 32)

  let verified = false
  for (const secret of secrets) {
    const key = await hmacKey(secret)
    for (const candidate of candidates) {
      if (await crypto.subtle.verify('HMAC', key, candidate, signed)) verified = true
    }
  }
  if (!verified) throw new WebhookVerificationError('signature', 'No webhook signature matches: wrong secret, or the body was changed (parsed and serialized again?).')

  let event: unknown
  try {
    event = JSON.parse(new TextDecoder().decode(body))
  }
  catch {
    throw new WebhookVerificationError('payload', 'The webhook body is not valid JSON.')
  }
  const message = event as Partial<SurgeWebhookEvent> | null
  if (!message || typeof message !== 'object' || typeof message.type !== 'string' || typeof message.timestamp !== 'string' || !message.data || typeof message.data !== 'object') {
    throw new WebhookVerificationError('payload', 'The webhook body is not a { type, timestamp, data } message.')
  }
  return message as T
}
