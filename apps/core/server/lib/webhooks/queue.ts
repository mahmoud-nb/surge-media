import {
  WEBHOOK_BACKLOG_LIMIT,
  type WebhookDeliveryError,
  type WebhookDisabledReason,
  webhookFailing,
  webhookRetryDelay,
} from '#shared/utils/webhooks'
import type { Prisma, WebhookDelivery, WebhookEndpoint } from '../../generated/prisma/client'

/**
 * File persistante des livraisons (.claude/architecture-webhooks.md § 7, WH10 à WH17) : une ligne `WebhookDelivery`
 * par événement et par destination, prise par un processus à la fois (bail), essais différés selon le calendrier,
 * désactivation automatique d'une destination qui échoue. Même méthode que la file vidéo (video-processing/jobs.ts) :
 * prise atomique par `updateMany` conditionnel au statut (sans `SKIP LOCKED`, portable sur les trois bases), chaque
 * écriture d'une livraison en cours conditionnée au bail (`id`, `lockedBy`, `RUNNING`), aucune exception après une
 * écriture. Le magasin est injecté : la logique est testée sur un magasin en mémoire (tests/webhooks.test.ts).
 */

type Count = Promise<{ count: number }>

/** Opérations utilisées par la file (sous-ensemble du client Prisma). */
export interface WebhookStore {
  webhookDelivery: {
    findMany: (args: { where?: Prisma.WebhookDeliveryWhereInput, orderBy?: Prisma.WebhookDeliveryOrderByWithRelationInput[], take?: number }) => Promise<WebhookDelivery[]>
    updateMany: (args: { where: Prisma.WebhookDeliveryWhereInput, data: Prisma.WebhookDeliveryUncheckedUpdateManyInput }) => Count
    count: (args: { where?: Prisma.WebhookDeliveryWhereInput }) => Promise<number>
  }
  webhookEndpoint: {
    findMany: (args: { where?: Prisma.WebhookEndpointWhereInput }) => Promise<WebhookEndpoint[]>
    updateMany: (args: { where: Prisma.WebhookEndpointWhereInput, data: Prisma.WebhookEndpointUncheckedUpdateManyInput }) => Count
  }
}

/** Bail d'une livraison : un envoi dure 15 s au plus, renouvellement inutile. */
export const DELIVERY_LEASE_MS = 60_000
/** Livraisons lues à chaque recherche (multiplié par le nombre de places libres). */
const CLAIM_LOOKAHEAD = 4
const REAP_BATCH = 200

/** Livraison prise par ce processus. */
export interface DeliveryLease {
  id: string
  eventId: string
  endpointId: string
  lockedBy: string
  attempts: number
}

/** Résultat d'un essai à enregistrer. */
export interface AttemptRecord {
  ok: boolean
  status: number | null
  durationMs: number
  error: WebhookDeliveryError | null
  response: string | null
  retryAfterMs: number | null
}

function leaseWhere(lease: Pick<DeliveryLease, 'id' | 'lockedBy'>): Prisma.WebhookDeliveryWhereInput {
  return { id: lease.id, lockedBy: lease.lockedBy, status: 'RUNNING' }
}

const RELEASED = { lockedBy: null, leaseUntil: null } as const

/**
 * Prend jusqu'à `slots` livraisons prêtes (les plus anciennes d'abord), en respectant `perEndpoint` envois
 * simultanés par destination (`busy` : envois déjà en cours dans ce processus, par destination). Prise conditionnelle
 * au statut QUEUED : une livraison prise entre-temps par un autre processus est sautée.
 *
 * Une destination qui a tous ses envois en cours est écartée de la recherche : sinon, la file d'une destination lente
 * (les livraisons les plus anciennes) remplirait chaque lecture et retarderait toutes les autres. La lecture reprend
 * tant qu'il reste des places et qu'une nouvelle destination vient d'être saturée.
 */
export async function claimDeliveries(
  store: WebhookStore,
  workerId: string,
  now: Date,
  slots: number,
  perEndpoint: number,
  busy: ReadonlyMap<string, number> = new Map(),
): Promise<DeliveryLease[]> {
  if (slots <= 0) return []
  const taken = new Map(busy)
  const saturated = () => [...taken].filter(([, count]) => count >= perEndpoint).map(([endpointId]) => endpointId)
  const leases: DeliveryLease[] = []
  for (;;) {
    const excluded = saturated()
    const take = slots * CLAIM_LOOKAHEAD
    const candidates = await store.webhookDelivery.findMany({
      where: { status: 'QUEUED', runAfter: { lte: now }, ...(excluded.length > 0 ? { endpointId: { notIn: excluded } } : {}) },
      orderBy: [{ runAfter: 'asc' }, { createdAt: 'asc' }],
      take,
    })
    for (const delivery of candidates) {
      if (leases.length >= slots) break
      if ((taken.get(delivery.endpointId) ?? 0) >= perEndpoint) continue
      const { count } = await store.webhookDelivery.updateMany({
        where: { id: delivery.id, status: 'QUEUED' },
        data: { status: 'RUNNING', lockedBy: workerId, leaseUntil: new Date(now.getTime() + DELIVERY_LEASE_MS) },
      })
      if (count !== 1) continue
      taken.set(delivery.endpointId, (taken.get(delivery.endpointId) ?? 0) + 1)
      leases.push({ id: delivery.id, eventId: delivery.eventId, endpointId: delivery.endpointId, lockedBy: workerId, attempts: delivery.attempts })
    }
    // Places prises, file lue en entier, ou aucune destination de plus à écarter : terminé.
    if (leases.length >= slots || candidates.length < take || saturated().length === excluded.length) return leases
  }
}

/** Issue d'un essai enregistré : réussi, nouvel essai prévu, échec définitif, ou livraison perdue (bail échu, annulée). */
export type AttemptOutcome
  = | { kind: 'succeeded' }
    | { kind: 'retry', runAfter: Date }
    | { kind: 'failed' }
    | { kind: 'lost' }

function attemptData(record: AttemptRecord) {
  return {
    lastStatus: record.status,
    lastDurationMs: record.durationMs,
    lastError: record.error,
    lastResponse: record.response,
  }
}

/**
 * Enregistre un essai (`random` ∈ [0, 1) pour l'aléa du calendrier). Succès : destination remise à zéro. Échec :
 * nouvel essai différé tant qu'il en reste, sinon échec définitif ; la destination compte l'échec. La désactivation
 * éventuelle est décidée ensuite (`endpointVerdict`).
 */
export async function recordAttempt(store: WebhookStore, lease: DeliveryLease, record: AttemptRecord, now: Date, random: number): Promise<AttemptOutcome> {
  const attempts = lease.attempts + 1
  if (record.ok) {
    const { count } = await store.webhookDelivery.updateMany({
      where: leaseWhere(lease),
      data: { status: 'SUCCEEDED', attempts, finishedAt: now, ...RELEASED, ...attemptData(record) },
    })
    if (count !== 1) return { kind: 'lost' }
    await store.webhookEndpoint.updateMany({ where: { id: lease.endpointId }, data: { lastSuccessAt: now, failureStreak: 0 } })
    return { kind: 'succeeded' }
  }
  const delay = record.status === 410 ? null : webhookRetryDelay(attempts, record.retryAfterMs, random)
  const runAfter = delay === null ? null : new Date(now.getTime() + delay)
  const { count } = await store.webhookDelivery.updateMany({
    where: leaseWhere(lease),
    data: runAfter
      ? { status: 'QUEUED', attempts, runAfter, ...RELEASED, ...attemptData(record) }
      : { status: 'FAILED', attempts, finishedAt: now, ...RELEASED, ...attemptData(record) },
  })
  if (count !== 1) return { kind: 'lost' }
  await store.webhookEndpoint.updateMany({ where: { id: lease.endpointId }, data: { lastFailureAt: now, failureStreak: { increment: 1 } } })
  return runAfter ? { kind: 'retry', runAfter } : { kind: 'failed' }
}

/**
 * Faut-il désactiver la destination après cet essai ? `410` (le récepteur n'existe plus), échecs ininterrompus
 * (3 jours sans 2xx et 10 échecs d'affilée), ou plus de 50 000 livraisons en attente. null : rien à faire.
 */
export async function endpointVerdict(store: WebhookStore, endpointId: string, record: AttemptRecord, now: Date): Promise<WebhookDisabledReason | null> {
  if (record.ok) return null
  if (record.status === 410) return 'gone'
  const [endpoint] = await store.webhookEndpoint.findMany({ where: { id: endpointId, enabled: true } })
  if (!endpoint) return null
  if (webhookFailing(endpoint, now.getTime())) return 'failing'
  return null
}

/** Plafond de livraisons en attente dépassé ? (vérifié à l'émission, par destination) */
export async function backlogExceeded(store: WebhookStore, endpointId: string): Promise<boolean> {
  const queued = await store.webhookDelivery.count({ where: { endpointId, status: 'QUEUED' } })
  return queued >= WEBHOOK_BACKLOG_LIMIT
}

/**
 * Désactive une destination encore active et annule ses livraisons en attente. false : déjà désactivée (par une autre
 * livraison, un autre processus ou une personne) — rien n'est écrit, rien à journaliser.
 */
export async function disableEndpoint(store: WebhookStore, endpointId: string, reason: WebhookDisabledReason, now: Date): Promise<boolean> {
  const { count } = await store.webhookEndpoint.updateMany({
    where: { id: endpointId, enabled: true },
    data: { enabled: false, disabledReason: reason, disabledAt: now },
  })
  if (count !== 1) return false
  await cancelQueuedDeliveries(store, endpointId, now)
  return true
}

/** Annule les livraisons en attente d'une destination (désactivée, mise en pause). */
export async function cancelQueuedDeliveries(store: WebhookStore, endpointId: string, now: Date): Promise<number> {
  const { count } = await store.webhookDelivery.updateMany({
    where: { endpointId, status: 'QUEUED' },
    data: { status: 'CANCELLED', finishedAt: now, lastError: 'disabled', ...RELEASED },
  })
  return count
}

/** Livraison rendue à la file sans compter d'essai (arrêt du processus, destination illisible pour l'instant). */
export async function releaseDelivery(store: WebhookStore, lease: DeliveryLease, now: Date): Promise<boolean> {
  const { count } = await store.webhookDelivery.updateMany({ where: leaseWhere(lease), data: { status: 'QUEUED', runAfter: now, ...RELEASED } })
  return count === 1
}

/** Livraison abandonnée sans envoi (destination désactivée ou supprimée entre-temps). */
export async function cancelDelivery(store: WebhookStore, lease: DeliveryLease, now: Date, error: WebhookDeliveryError): Promise<boolean> {
  const { count } = await store.webhookDelivery.updateMany({ where: leaseWhere(lease), data: { status: 'CANCELLED', finishedAt: now, lastError: error, ...RELEASED } })
  return count === 1
}

/** Baux échus (processus arrêté net pendant un envoi) : livraisons remises en file, sans compter d'essai. */
export async function reapExpiredDeliveries(store: WebhookStore, now: Date): Promise<number> {
  const expired = await store.webhookDelivery.findMany({ where: { status: 'RUNNING', leaseUntil: { lt: now } }, take: REAP_BATCH })
  let count = 0
  for (const delivery of expired) {
    const result = await store.webhookDelivery.updateMany({
      where: { id: delivery.id, status: 'RUNNING', lockedBy: delivery.lockedBy, leaseUntil: { lt: now } },
      data: { status: 'QUEUED', runAfter: now, ...RELEASED },
    })
    count += result.count
  }
  return count
}

/**
 * Renvoi manuel d'une livraison terminée (échouée, annulée, ou réussie) : remise en file, essais remis à zéro.
 * false : livraison en file ou en cours (rien à renvoyer).
 */
export async function retryDelivery(store: WebhookStore, deliveryId: string, now: Date): Promise<boolean> {
  const { count } = await store.webhookDelivery.updateMany({
    where: { id: deliveryId, status: { in: ['FAILED', 'CANCELLED', 'SUCCEEDED'] } },
    data: { status: 'QUEUED', attempts: 0, runAfter: now, finishedAt: null, ...RELEASED },
  })
  return count === 1
}

/** Renvoi en bloc des échecs récents d'une destination (après une réactivation) ; renvoie leur nombre. */
export async function retryFailedDeliveries(store: WebhookStore, endpointId: string, since: Date, now: Date): Promise<number> {
  const { count } = await store.webhookDelivery.updateMany({
    where: { endpointId, status: { in: ['FAILED', 'CANCELLED'] }, createdAt: { gte: since } },
    data: { status: 'QUEUED', attempts: 0, runAfter: now, finishedAt: null, ...RELEASED },
  })
  return count
}
