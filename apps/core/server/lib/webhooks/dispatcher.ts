import { WEBHOOK_SECRET_OVERLAP_MS } from '#shared/utils/webhooks'
import { openSecret, SecretBoxError } from '../crypto/secret-box'
import { useWorkerId } from '../video-processing/worker-id'
import { onWebhookDisabled } from './notify'
import { webhookMessageId } from './payload'
import {
  type AttemptRecord,
  cancelDelivery,
  claimDeliveries,
  type DeliveryLease,
  disableEndpoint,
  endpointVerdict,
  reapExpiredDeliveries,
  recordAttempt,
  type WebhookStore,
} from './queue'
import { sendWebhook, type WebhookAttemptResult } from './send'
import { secretKeyMaterial, useWebhookSettings } from './settings'
import { signWebhook } from './signature'
import { log } from '../log'
import { detached, SPAN_KIND, withTrace } from '../tracing'

/**
 * Boucle de livraison des webhooks (.claude/architecture-webhooks.md § 7.1, WH11, WH12) : tourne dans chaque processus
 * dont `NUXT_WEBHOOKS_DISPATCH` vaut `on` (serveur web, processus de travail) ; la file en base partage le travail sans
 * double envoi. Réveil immédiat quand ce processus écrit un événement ; sinon une lecture toutes les 5 s, faite
 * seulement quand l'instance a au moins une destination active. 16 envois simultanés par processus, 4 par destination.
 */

export const WEBHOOK_SECRET_CONTEXT = 'surge-media/webhooks/v1'
const MAX_IN_FLIGHT = 16
const PER_ENDPOINT = 4
const POLL_MS = 5_000
const ACTIVE_CHECK_MS = 60_000
const REAP_MS = 60_000
const PURGE_MS = 3_600_000
const STOP_WAIT_MS = 5_000

/** Secrets valables d'une destination, nouveau d'abord ; l'ancien seulement pendant la rotation (24 h). */
export function endpointSecrets(endpoint: { id: string, secret: string, previousSecret: string | null, previousSecretExpiresAt: Date | null }, key: string | undefined, now: number): string[] {
  const secrets = [openSecret(endpoint.secret, endpoint.id, key, WEBHOOK_SECRET_CONTEXT).toString('utf8')]
  if (endpoint.previousSecret && endpoint.previousSecretExpiresAt && endpoint.previousSecretExpiresAt.getTime() > now) {
    try {
      secrets.push(openSecret(endpoint.previousSecret, endpoint.id, key, WEBHOOK_SECRET_CONTEXT).toString('utf8'))
    }
    catch {
      // Ancien secret illisible : le nouveau suffit.
    }
  }
  return secrets
}

/** Garde-fou : le recouvrement ne dépasse jamais 24 h, même si la date en base a été trafiquée. */
export function previousSecretExpiry(now: number): Date {
  return new Date(now + WEBHOOK_SECRET_OVERLAP_MS)
}

function failure(error: AttemptRecord['error']): WebhookAttemptResult {
  return { ok: false, status: null, durationMs: 0, error, response: null, retryAfterMs: null }
}

export interface DeliveryOptions {
  /** Envoi de test : un seul essai (pas de nouvel essai), destination envoyée même en pause, compteurs intacts. */
  test?: boolean
}

/**
 * Envoie une livraison prise et enregistre l'essai ; désactive la destination si c'est le verdict. Renvoie le
 * résultat de l'essai (affiché après un envoi de test).
 */
export function processDelivery(lease: DeliveryLease, options: DeliveryOptions = {}): Promise<WebhookAttemptResult> {
  const attributes = { 'surgemedia.webhook.delivery.id': lease.id, 'surgemedia.webhook.endpoint.id': lease.endpointId, 'surgemedia.webhook.attempt': lease.attempts + 1 }
  return withTrace('webhook.deliver', attributes, async (span) => {
    const result = await deliver(lease, options)
    span?.set({ 'http.response.status_code': result.status ?? undefined, 'error.type': result.error ?? undefined })
    if (span && !result.ok) span.failed = true
    return result
  }, SPAN_KIND.client)
}

async function deliver(lease: DeliveryLease, options: DeliveryOptions): Promise<WebhookAttemptResult> {
  const prisma = await usePrisma()
  const delivery = await prisma.webhookDelivery.findUnique({ where: { id: lease.id }, include: { event: true, endpoint: true } })
  if (!delivery) return failure('disabled')
  const { endpoint, event } = delivery
  if (!endpoint.enabled && !options.test) {
    await cancelDelivery(prisma, lease, new Date(), 'disabled')
    return failure('disabled')
  }
  const started = Date.now()
  let result: WebhookAttemptResult
  try {
    const secrets = endpointSecrets(endpoint, secretKeyMaterial(), started)
    const id = webhookMessageId(event.id)
    const timestamp = Math.floor(started / 1000)
    const body = typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload)
    result = await sendWebhook({
      url: endpoint.url,
      body,
      headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': signWebhook(id, timestamp, body, secrets) },
      policy: { allowed: useWebhookSettings().allowed },
    })
  }
  catch (error) {
    if (!(error instanceof SecretBoxError)) log.error('webhook.delivery.send_failed', { deliveryId: lease.id }, error)
    result = failure(error instanceof SecretBoxError ? 'secret' : 'connection')
  }
  const now = new Date()
  if (options.test) {
    await recordTestAttempt(prisma, lease, result, now)
    return result
  }
  const outcome = await recordAttempt(prisma, lease, result, now, Math.random())
  if (outcome.kind === 'lost') return result
  const reason = await endpointVerdict(prisma, endpoint.id, result, now)
  if (reason && await disableEndpoint(prisma, endpoint.id, reason, now)) await onWebhookDisabled(endpoint.id, reason, now)
  return result
}

/** Essai de test : statut final aussitôt (réussi ou échoué), sans nouvel essai ni compteur de la destination. */
async function recordTestAttempt(store: WebhookStore, lease: DeliveryLease, result: WebhookAttemptResult, now: Date): Promise<void> {
  await store.webhookDelivery.updateMany({
    where: { id: lease.id, lockedBy: lease.lockedBy, status: 'RUNNING' },
    data: {
      status: result.ok ? 'SUCCEEDED' : 'FAILED',
      attempts: lease.attempts + 1,
      finishedAt: now,
      lockedBy: null,
      leaseUntil: null,
      lastStatus: result.status,
      lastDurationMs: result.durationMs,
      lastError: result.error,
      lastResponse: result.response,
    },
  })
}

/** Purge des événements (et de leurs livraisons) plus anciens que la rétention (WH17). */
export async function purgeWebhookHistory(now: Date, retentionDays: number): Promise<number> {
  const prisma = await usePrisma()
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000)
  await prisma.webhookDelivery.deleteMany({ where: { event: { createdAt: { lt: cutoff } } } })
  const { count } = await prisma.webhookEvent.deleteMany({ where: { createdAt: { lt: cutoff } } })
  return count
}

interface Dispatcher {
  wake: () => void
  stop: () => Promise<void>
}

let current: Dispatcher | null = null

/** Réveille la boucle de ce processus (événement écrit, renvoi demandé). Sans effet si elle ne tourne pas ici. */
export function wakeWebhookDispatcher(): void {
  current?.wake()
}

/** Démarre la boucle de ce processus (une seule) ; renvoie la fonction d'arrêt. */
export function startWebhookDispatcher(): Dispatcher {
  if (current) return current
  const workerId = useWorkerId()
  const inFlight = new Map<string, { endpointId: string, done: Promise<void> }>()
  let stopping = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let again = false
  let activeCheckedAt = 0
  let active = false
  let reapedAt = 0
  let purgedAt = 0

  const schedule = (delay: number) => {
    if (stopping) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void tick(), delay)
  }

  async function hasActiveEndpoints(now: number): Promise<boolean> {
    if (now - activeCheckedAt < ACTIVE_CHECK_MS) return active
    activeCheckedAt = now
    const prisma = await usePrisma()
    active = (await prisma.webhookEndpoint.count({ where: { enabled: true } })) > 0
    return active
  }

  async function housekeeping(now: number): Promise<void> {
    const prisma = await usePrisma()
    if (now - reapedAt >= REAP_MS) {
      reapedAt = now
      await reapExpiredDeliveries(prisma, new Date(now))
    }
    if (now - purgedAt >= PURGE_MS) {
      purgedAt = now
      await purgeWebhookHistory(new Date(now), useWebhookSettings().retentionDays)
    }
  }

  async function tick(woken = false): Promise<void> {
    if (stopping) return
    if (running) {
      again = true
      return
    }
    running = true
    let claimed = 0
    try {
      const now = Date.now()
      if (woken || await hasActiveEndpoints(now)) {
        if (woken) active = true
        await housekeeping(now)
        const busy = new Map<string, number>()
        for (const { endpointId } of inFlight.values()) busy.set(endpointId, (busy.get(endpointId) ?? 0) + 1)
        const leases = await claimDeliveries(await usePrisma(), workerId, new Date(now), MAX_IN_FLIGHT - inFlight.size, PER_ENDPOINT, busy)
        claimed = leases.length
        for (const lease of leases) {
          const done = processDelivery(lease)
            .then(() => undefined, (error: unknown) => log.error('webhook.delivery.failed', { deliveryId: lease.id }, error))
            .finally(() => {
              inFlight.delete(lease.id)
              schedule(0)
            })
          inFlight.set(lease.id, { endpointId: lease.endpointId, done })
        }
      }
    }
    catch (error) {
      log.error('webhook.queue.failed', {}, error)
    }
    finally {
      running = false
    }
    if (again) {
      again = false
      schedule(0)
    }
    else if (claimed === 0 || inFlight.size >= MAX_IN_FLIGHT) {
      schedule(POLL_MS)
    }
    else {
      schedule(0)
    }
  }

  current = {
    wake: () => {
      if (stopping) return
      if (timer) clearTimeout(timer)
      timer = null
      // Réveil par une requête : la boucle n'appartient pas à sa trace.
      detached(() => void tick(true))
    },
    stop: async () => {
      stopping = true
      if (timer) clearTimeout(timer)
      const pending = [...inFlight.values()].map(item => item.done)
      await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, STOP_WAIT_MS))])
      current = null
    },
  }
  schedule(1_000)
  return current
}
