/**
 * Webhooks : catalogue des événements, bornes et règles partagées par le serveur et l'interface
 * (architecture : .claude/architecture-webhooks.md). Fonctions pures, testées (tests/webhooks.test.ts).
 */

/** Types d'événements (WH3) : segments séparés par des points, lettres, chiffres et `_` (Standard Webhooks). */
export const WEBHOOK_EVENT_TYPES = [
  'media.created',
  'media.updated',
  'media.trashed',
  'media.restored',
  'media.deleted',
  'media.processing.completed',
  'media.processing.failed',
  'webhook.test',
] as const
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number]

/** Types auxquels une destination peut s'abonner (l'événement de test est toujours envoyé à la destination visée). */
export const WEBHOOK_SUBSCRIBABLE_TYPES = WEBHOOK_EVENT_TYPES.filter(type => type !== 'webhook.test') as Exclude<WebhookEventType, 'webhook.test'>[]
export type WebhookSubscribableType = Exclude<WebhookEventType, 'webhook.test'>

/** Abonnement à tous les types, y compris ceux qu'une version future ajoutera. */
export const WEBHOOK_ALL_EVENTS = '*'

/** Champs signalés par `media.updated` (`data.changes`), dans cet ordre. */
export const MEDIA_CHANGE_FIELDS = ['file', 'poster', 'focalPoint', 'visibility', 'folder', 'tags', 'title', 'altText', 'tracks'] as const
export type MediaChangeField = (typeof MEDIA_CHANGE_FIELDS)[number]

/** Origine d'un nouveau média du projet (`media.created`, `data.origin`). */
export const MEDIA_CREATED_ORIGINS = ['upload', 'duplicate', 'move'] as const
export type MediaCreatedOrigin = (typeof MEDIA_CREATED_ORIGINS)[number]

/** Raison d'une disparition du projet (`media.deleted`, `data.reason`). */
export const MEDIA_DELETED_REASONS = ['purged', 'moved'] as const
export type MediaDeletedReason = (typeof MEDIA_DELETED_REASONS)[number]

/** Statuts d'une livraison. */
export const WEBHOOK_DELIVERY_STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'] as const
export type WebhookDeliveryStatusValue = (typeof WEBHOOK_DELIVERY_STATUSES)[number]

/** Raisons d'une désactivation automatique (WH15). */
export const WEBHOOK_DISABLED_REASONS = ['failing', 'gone', 'backlog'] as const
export type WebhookDisabledReason = (typeof WEBHOOK_DISABLED_REASONS)[number]

/**
 * Erreurs d'un essai sans réponse exploitable (`WebhookDelivery.lastError`), traduites par l'interface
 * (`webhooks.deliveryErrors.*`). `forbidden_address` reste volontairement vague (§ 8, point 8).
 */
export const WEBHOOK_DELIVERY_ERRORS = [
  'timeout', // délai total de 15 s dépassé
  'connection', // connexion refusée, coupée, nom introuvable
  'tls', // certificat refusé
  'forbidden_address', // adresse interdite par la garde réseau
  'redirect', // réponse 3xx (aucune redirection suivie)
  'http_status', // réponse hors 2xx
  'disabled', // destination désactivée ou supprimée pendant l'attente
  'secret', // secret illisible (clé de chiffrement absente ou changée)
] as const
export type WebhookDeliveryError = (typeof WEBHOOK_DELIVERY_ERRORS)[number]

/** Codes d'erreur des routes des webhooks (`data.code`), traduits par l'interface (`webhooks.errors.*`). */
export const WEBHOOK_ERROR_CODES = [
  'WEBHOOK_LIMIT_REACHED', // 20 destinations par projet
  'WEBHOOK_URL_INVALID', // URL mal formée, identifiants, fragment, trop longue
  'WEBHOOK_URL_INSECURE', // http:// hors des réseaux autorisés par l'exploitant
  'WEBHOOK_URL_FORBIDDEN', // adresse IP interdite (réseau interne non ouvert par l'exploitant)
  'WEBHOOK_EVENTS_INVALID', // aucun type, ou type inconnu
  'WEBHOOK_ENCRYPTION_KEY_MISSING', // NUXT_MFA_ENCRYPTION_KEY absente ou trop courte : secret impossible à chiffrer
  'WEBHOOKS_DISABLED', // NUXT_WEBHOOKS_ENABLED=off, ou mode démo
  'WEBHOOK_DELIVERY_NOT_RETRYABLE', // livraison en file ou en cours : rien à renvoyer
] as const
export type WebhookErrorCode = (typeof WEBHOOK_ERROR_CODES)[number]

/** Destinations par projet (WH1). */
export const MAX_WEBHOOK_ENDPOINTS = 20
/** Longueur maximale d'une URL de destination (borne des colonnes texte sous MySQL). */
export const WEBHOOK_URL_MAX_LENGTH = 191
/** Longueur maximale de la description. */
export const WEBHOOK_DESCRIPTION_MAX_LENGTH = 191

/**
 * Délais avant chaque essai (WH14, calendrier de Standard Webhooks) : le premier tout de suite, puis 5 s,
 * 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h, 24 h — dix essais sur environ trois jours.
 */
export const WEBHOOK_RETRY_DELAYS_MS = [0, 5_000, 300_000, 1_800_000, 7_200_000, 18_000_000, 36_000_000, 50_400_000, 72_000_000, 86_400_000] as const
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length
/** Aléa appliqué à chaque délai (±10 %) : des essais ne repartent pas tous ensemble après une panne. */
export const WEBHOOK_RETRY_JITTER = 0.1
/** `Retry-After` respecté jusqu'à 1 h (WH13). */
export const WEBHOOK_RETRY_AFTER_MAX_MS = 3_600_000

/** Désactivation automatique (WH15) : 3 jours sans 2xx et 10 échecs d'affilée, ou trop de livraisons en attente. */
export const WEBHOOK_FAILING_WINDOW_MS = 3 * 24 * 3_600_000
export const WEBHOOK_FAILING_STREAK = 10
export const WEBHOOK_BACKLOG_LIMIT = 50_000

/** Rotation du secret (WH9) : l'ancien reste valable 24 h. */
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 3_600_000

/** Rétention par défaut des événements et livraisons (WH17). */
export const WEBHOOK_DEFAULT_RETENTION_DAYS = 30

/** Lecture d'une liste d'abonnements (`events` en base) : types connus seulement, `*` gardé tel quel. */
export function parseWebhookEvents(value: string): WebhookSubscribableType[] | typeof WEBHOOK_ALL_EVENTS {
  const tokens = value.split(/\s+/).filter(Boolean)
  if (tokens.includes(WEBHOOK_ALL_EVENTS)) return WEBHOOK_ALL_EVENTS
  return WEBHOOK_SUBSCRIBABLE_TYPES.filter(type => tokens.includes(type))
}

/** Écriture d'une liste d'abonnements (ordre du catalogue, sans doublon) ; `*` quand tous les types sont choisis par ce mot. */
export function formatWebhookEvents(events: readonly string[] | typeof WEBHOOK_ALL_EVENTS): string {
  if (events === WEBHOOK_ALL_EVENTS || events.includes(WEBHOOK_ALL_EVENTS)) return WEBHOOK_ALL_EVENTS
  return WEBHOOK_SUBSCRIBABLE_TYPES.filter(type => events.includes(type)).join(' ')
}

/** La destination reçoit-elle ce type ? (`events` tel qu'en base) */
export function webhookSubscribes(events: string, type: WebhookEventType): boolean {
  if (type === 'webhook.test') return false
  const parsed = parseWebhookEvents(events)
  return parsed === WEBHOOK_ALL_EVENTS || parsed.includes(type)
}

/** Champs changés, dans l'ordre du catalogue, sans doublon ni inconnu. */
export function normalizeChanges(changes: readonly string[]): MediaChangeField[] {
  return MEDIA_CHANGE_FIELDS.filter(field => changes.includes(field))
}

/**
 * Délai avant l'essai `attempt + 1` après `attempt` essais échoués (pur) : calendrier ± aléa, ou `Retry-After`
 * quand le récepteur l'a donné (plafonné à 1 h, jamais moins que le calendrier). null : plus d'essai.
 * `random` ∈ [0, 1).
 */
export function webhookRetryDelay(attempts: number, retryAfterMs: number | null, random: number): number | null {
  if (attempts >= WEBHOOK_MAX_ATTEMPTS) return null
  const base = WEBHOOK_RETRY_DELAYS_MS[attempts] ?? 0
  const jittered = Math.round(base * (1 + WEBHOOK_RETRY_JITTER * (2 * random - 1)))
  if (retryAfterMs === null || !Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return jittered
  return Math.max(jittered, Math.min(retryAfterMs, WEBHOOK_RETRY_AFTER_MAX_MS))
}

/** Lecture de `Retry-After` : secondes ou date HTTP ; null si absent ou illisible. */
export function parseRetryAfter(value: string | null | undefined, now: number): number | null {
  if (!value) return null
  const text = value.trim()
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const date = Date.parse(text)
  return Number.isNaN(date) ? null : Math.max(0, date - now)
}

/** La destination doit-elle être désactivée pour échecs répétés ? (WH15, pur) */
export function webhookFailing(endpoint: { failureStreak: number, lastSuccessAt: Date | null, createdAt: Date }, now: number): boolean {
  if (endpoint.failureStreak < WEBHOOK_FAILING_STREAK) return false
  const since = (endpoint.lastSuccessAt ?? endpoint.createdAt).getTime()
  return now - since >= WEBHOOK_FAILING_WINDOW_MS
}

/**
 * Auteur d'un événement (`data.actor`, WH6) : personne (administration), identifiant d'API (avec le sujet d'un jeton
 * délégué) ou système (traitement vidéo, CLI, purge). Identifiants opaques seulement : une application reconnaît ses
 * propres écritures et évite les boucles.
 */
export type WebhookActor
  = | { type: 'user', id: string }
    | { type: 'credential', id: string, subject?: string }
    | { type: 'system' }

export const SYSTEM_ACTOR: WebhookActor = { type: 'system' }
