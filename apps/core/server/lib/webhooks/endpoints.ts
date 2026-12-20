import type { CreateWebhookInput, UpdateWebhookInput, WebhookDeliveryFilter } from '#shared/schemas/webhooks'
import {
  formatWebhookEvents,
  MAX_WEBHOOK_ENDPOINTS,
  parseWebhookEvents,
  type WebhookActor,
  type WebhookErrorCode,
} from '#shared/utils/webhooks'
import type { Prisma, WebhookDelivery, WebhookEndpoint } from '../../generated/prisma/client'
import { SECRET_KEY_MIN_LENGTH, sealSecret } from '../crypto/secret-box'
import { endpointSecrets, previousSecretExpiry, processDelivery, wakeWebhookDispatcher, WEBHOOK_SECRET_CONTEXT } from './dispatcher'
import { checkWebhookUrl } from './network'
import { webhookBody, webhookMessageId } from './payload'
import { cancelQueuedDeliveries, retryDelivery, retryFailedDeliveries } from './queue'
import type { WebhookAttemptResult } from './send'
import { secretKeyMaterial, useWebhookSettings } from './settings'
import { generateWebhookSecret } from './signature'

/**
 * Destinations des webhooks d'un projet (.claude/architecture-webhooks.md § 11) : création (secret montré une fois,
 * chiffré en base), modification, pause et reprise, rotation du secret, suppression, envoi de test, historique des
 * livraisons et renvoi. Les routes vérifient la portée `project:credentials` et journalisent.
 */

export function webhookError(statusCode: 404 | 409 | 422, code: WebhookErrorCode) {
  return createError({ statusCode, statusMessage: code, data: { code } })
}

/** Les webhooks sont-ils utilisables ici ? 409 WEBHOOKS_DISABLED sinon (réglage, démo). */
export function requireWebhooksEnabled(): void {
  if (!useWebhookSettings().enabled) throw webhookError(409, 'WEBHOOKS_DISABLED')
}

function requireKey(): string {
  const key = secretKeyMaterial()
  if (!key || key.length < SECRET_KEY_MIN_LENGTH) throw webhookError(409, 'WEBHOOK_ENCRYPTION_KEY_MISSING')
  return key
}

function checkedUrl(raw: string): string {
  const check = checkWebhookUrl(raw, { allowed: useWebhookSettings().allowed })
  if (!check.ok) throw webhookError(422, check.code)
  return check.url
}

/**
 * État du service pour l'interface : `enabled` (faux : réglage NUXT_WEBHOOKS_ENABLED=off ou démo, `disabledBy`),
 * `internalNetworks` (réseaux internes ouverts par l'exploitant : http:// permis vers eux), `keyMissing` (clé de
 * chiffrement absente : création et rotation impossibles, secrets existants illisibles).
 */
export function webhookService() {
  const settings = useWebhookSettings()
  const key = secretKeyMaterial()
  return {
    enabled: settings.enabled,
    disabledBy: settings.disabledBy,
    internalNetworks: settings.allowed !== null,
    keyMissing: !key || key.length < SECRET_KEY_MIN_LENGTH,
  }
}

export function toWebhookSummary(endpoint: WebhookEndpoint, queued = 0, now = Date.now()) {
  return {
    id: endpoint.id,
    url: endpoint.url,
    description: endpoint.description,
    events: parseWebhookEvents(endpoint.events),
    enabled: endpoint.enabled,
    disabledReason: endpoint.disabledReason,
    disabledAt: endpoint.disabledAt,
    lastSuccessAt: endpoint.lastSuccessAt,
    lastFailureAt: endpoint.lastFailureAt,
    failureStreak: endpoint.failureStreak,
    /** Fin du recouvrement d'une rotation de secret en cours, sinon null. */
    previousSecretExpiresAt: endpoint.previousSecretExpiresAt && endpoint.previousSecretExpiresAt.getTime() > now ? endpoint.previousSecretExpiresAt : null,
    queued,
    createdAt: endpoint.createdAt,
    updatedAt: endpoint.updatedAt,
  }
}
export type WebhookSummary = ReturnType<typeof toWebhookSummary>

async function queuedCounts(endpointIds: readonly string[]): Promise<Map<string, number>> {
  if (endpointIds.length === 0) return new Map()
  const prisma = await usePrisma()
  const groups = await prisma.webhookDelivery.groupBy({ by: ['endpointId'], where: { endpointId: { in: [...endpointIds] }, status: 'QUEUED' }, _count: { _all: true } })
  return new Map(groups.map(group => [group.endpointId, group._count._all]))
}

export async function listWebhooks(projectId: string): Promise<WebhookSummary[]> {
  const prisma = await usePrisma()
  const endpoints = await prisma.webhookEndpoint.findMany({ where: { projectId }, orderBy: [{ createdAt: 'asc' }] })
  const counts = await queuedCounts(endpoints.map(endpoint => endpoint.id))
  return endpoints.map(endpoint => toWebhookSummary(endpoint, counts.get(endpoint.id) ?? 0))
}

/** Destination du projet, ou 404. */
export async function findWebhook(projectId: string, id: string): Promise<WebhookEndpoint> {
  const prisma = await usePrisma()
  const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id, projectId } })
  if (!endpoint) throw createError({ statusCode: 404, statusMessage: 'Webhook not found' })
  return endpoint
}

/**
 * Le secret se déchiffre-t-il avec la clé actuelle ? Faux sans clé ou après une restauration de la base avec une autre
 * clé (étude § 13) : aucun message ne part (erreur `secret`) tant que le secret n'est pas changé.
 */
export function webhookSecretReadable(endpoint: WebhookEndpoint): boolean {
  try {
    endpointSecrets({ ...endpoint, previousSecret: null }, secretKeyMaterial(), Date.now())
    return true
  }
  catch {
    return false
  }
}

export async function webhookSummary(endpoint: WebhookEndpoint): Promise<WebhookSummary> {
  return toWebhookSummary(endpoint, (await queuedCounts([endpoint.id])).get(endpoint.id) ?? 0)
}

/** Nouvelle destination : renvoie la destination et son secret en clair (montré une seule fois). */
export async function createWebhook(projectId: string, input: CreateWebhookInput, userId: string | null): Promise<{ webhook: WebhookSummary, secret: string }> {
  requireWebhooksEnabled()
  const key = requireKey()
  const url = checkedUrl(input.url)
  const prisma = await usePrisma()
  if (await prisma.webhookEndpoint.count({ where: { projectId } }) >= MAX_WEBHOOK_ENDPOINTS) throw webhookError(409, 'WEBHOOK_LIMIT_REACHED')
  const secret = generateWebhookSecret()
  // Le secret est chiffré avec l'identifiant en données associées : ligne créée d'abord, secret posé ensuite.
  const endpoint = await prisma.$transaction(async (tx) => {
    const created = await tx.webhookEndpoint.create({
      data: { projectId, url, description: input.description ?? null, events: formatWebhookEvents(input.events), secret: '', createdById: userId },
    })
    return tx.webhookEndpoint.update({ where: { id: created.id }, data: { secret: sealSecret(Buffer.from(secret), created.id, key, WEBHOOK_SECRET_CONTEXT) } })
  })
  return { webhook: toWebhookSummary(endpoint), secret }
}

/** Modification ; renvoie la destination et les champs changés (journal d'audit). */
export async function updateWebhook(endpoint: WebhookEndpoint, input: UpdateWebhookInput): Promise<{ webhook: WebhookSummary, changes: string[] }> {
  const data: Prisma.WebhookEndpointUncheckedUpdateInput = {}
  const changes: string[] = []
  if (input.url !== undefined) {
    const url = checkedUrl(input.url)
    if (url !== endpoint.url) {
      data.url = url
      changes.push('url')
    }
  }
  if (input.description !== undefined && (input.description ?? null) !== endpoint.description) {
    data.description = input.description ?? null
    changes.push('description')
  }
  if (input.events !== undefined) {
    const events = formatWebhookEvents(input.events)
    if (events !== endpoint.events) {
      data.events = events
      changes.push('events')
    }
  }
  const now = new Date()
  if (input.enabled !== undefined && input.enabled !== endpoint.enabled) {
    if (input.enabled) requireWebhooksEnabled()
    data.enabled = input.enabled
    // Reprise : une désactivation automatique est effacée, les échecs repartent de zéro.
    if (input.enabled) Object.assign(data, { disabledReason: null, disabledAt: null, failureStreak: 0 })
    else Object.assign(data, { disabledReason: null, disabledAt: now })
    changes.push('enabled')
  }
  const prisma = await usePrisma()
  const updated = changes.length ? await prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data }) : endpoint
  if (input.enabled === false && endpoint.enabled) await cancelQueuedDeliveries(prisma, endpoint.id, now)
  return { webhook: await webhookSummary(updated), changes }
}

/** Nouveau secret (montré une fois) ; l'ancien reste valable 24 h, les messages portent les deux signatures. */
export async function rotateWebhookSecret(endpoint: WebhookEndpoint): Promise<{ webhook: WebhookSummary, secret: string }> {
  const key = requireKey()
  const secret = generateWebhookSecret()
  const prisma = await usePrisma()
  const updated = await prisma.webhookEndpoint.update({
    where: { id: endpoint.id },
    data: {
      secret: sealSecret(Buffer.from(secret), endpoint.id, key, WEBHOOK_SECRET_CONTEXT),
      previousSecret: endpoint.secret,
      previousSecretExpiresAt: previousSecretExpiry(Date.now()),
    },
  })
  return { webhook: await webhookSummary(updated), secret }
}

/** Suppression : livraisons d'abord (aucune clé étrangère n'est supposée appliquée par la base), puis la destination. */
export async function deleteWebhook(endpoint: WebhookEndpoint): Promise<void> {
  const prisma = await usePrisma()
  await prisma.$transaction([
    prisma.webhookDelivery.deleteMany({ where: { endpointId: endpoint.id } }),
    prisma.webhookEndpoint.delete({ where: { id: endpoint.id } }),
  ])
}

/** Résultat d'un envoi de test, affiché aussitôt. */
export interface WebhookTestResult {
  deliveryId: string
  ok: boolean
  status: number | null
  durationMs: number
  error: WebhookAttemptResult['error']
  response: string | null
}

/**
 * Envoi de test (`webhook.test`) : un seul essai, fait pendant la requête (15 s au plus), même si la destination est en
 * pause ; il apparaît dans l'historique sans compter dans les échecs de la destination.
 */
export async function sendWebhookTest(endpoint: WebhookEndpoint, actor: WebhookActor): Promise<WebhookTestResult> {
  requireWebhooksEnabled()
  const prisma = await usePrisma()
  const now = new Date()
  const lockedBy = `test:${process.pid}:${Math.random().toString(36).slice(2, 10)}`
  const event = await prisma.webhookEvent.create({
    data: {
      projectId: endpoint.projectId,
      type: 'webhook.test',
      payload: webhookBody('webhook.test', now, { projectId: endpoint.projectId, endpointId: endpoint.id, actor }),
      // Prise d'emblée par cette requête : aucune boucle de livraison ne la verra en file.
      deliveries: { create: { endpointId: endpoint.id, status: 'RUNNING', lockedBy, leaseUntil: new Date(now.getTime() + 60_000) } },
    },
    include: { deliveries: true },
  })
  const delivery = event.deliveries[0]!
  const result = await processDelivery({ id: delivery.id, eventId: event.id, endpointId: endpoint.id, lockedBy, attempts: 0 }, { test: true })
  return { deliveryId: delivery.id, ok: result.ok, status: result.status, durationMs: result.durationMs, error: result.error, response: result.response }
}

const DELIVERY_PAGE = 50

function deliveryWhere(endpointId: string, filter: WebhookDeliveryFilter): Prisma.WebhookDeliveryWhereInput {
  if (filter === 'failed') return { endpointId, status: { in: ['FAILED', 'CANCELLED'] } }
  if (filter === 'queued') return { endpointId, status: { in: ['QUEUED', 'RUNNING'] } }
  return { endpointId }
}

type DeliveryWithEvent = WebhookDelivery & { event: { id: string, type: string, mediaId: string | null, createdAt: Date } }

export function toDeliverySummary(delivery: DeliveryWithEvent) {
  return {
    id: delivery.id,
    messageId: webhookMessageId(delivery.event.id),
    type: delivery.event.type,
    mediaId: delivery.event.mediaId,
    status: delivery.status,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.status === 'QUEUED' ? delivery.runAfter : null,
    lastStatus: delivery.lastStatus,
    lastDurationMs: delivery.lastDurationMs,
    lastError: delivery.lastError,
    lastResponse: delivery.lastResponse,
    createdAt: delivery.createdAt,
    updatedAt: delivery.updatedAt,
    finishedAt: delivery.finishedAt,
  }
}

/** Historique d'une destination, du plus récent au plus ancien, 50 par page (curseur : identifiant de la dernière). */
export async function listWebhookDeliveries(endpoint: WebhookEndpoint, filter: WebhookDeliveryFilter, cursor?: string) {
  const prisma = await usePrisma()
  const items = await prisma.webhookDelivery.findMany({
    where: deliveryWhere(endpoint.id, filter),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: DELIVERY_PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { event: { select: { id: true, type: true, mediaId: true, createdAt: true } } },
  })
  const page = items.slice(0, DELIVERY_PAGE)
  return { deliveries: page.map(toDeliverySummary), nextCursor: items.length > DELIVERY_PAGE ? page.at(-1)!.id : null }
}

/** Détail d'une livraison : résumé et corps envoyé. */
export async function getWebhookDelivery(endpoint: WebhookEndpoint, deliveryId: string) {
  const prisma = await usePrisma()
  const delivery = await prisma.webhookDelivery.findFirst({ where: { id: deliveryId, endpointId: endpoint.id }, include: { event: true } })
  if (!delivery) throw createError({ statusCode: 404, statusMessage: 'Delivery not found' })
  const payload = typeof delivery.event.payload === 'string' ? delivery.event.payload : JSON.stringify(delivery.event.payload)
  return { ...toDeliverySummary(delivery), payload }
}

/** Renvoi manuel d'une livraison terminée ; 409 si elle est en file ou en cours. */
export async function retryWebhookDelivery(endpoint: WebhookEndpoint, deliveryId: string): Promise<void> {
  requireWebhooksEnabled()
  const prisma = await usePrisma()
  const delivery = await prisma.webhookDelivery.findFirst({ where: { id: deliveryId, endpointId: endpoint.id }, select: { id: true } })
  if (!delivery) throw createError({ statusCode: 404, statusMessage: 'Delivery not found' })
  if (!await retryDelivery(prisma, delivery.id, new Date())) throw webhookError(409, 'WEBHOOK_DELIVERY_NOT_RETRYABLE')
  wakeWebhookDispatcher()
}

/** Jours couverts par « Renvoyer les échecs ». */
export const RETRY_FAILED_DAYS = 7

/** Renvoi des échecs des 7 derniers jours (après une réactivation) ; renvoie leur nombre. */
export async function retryFailedWebhookDeliveries(endpoint: WebhookEndpoint): Promise<number> {
  requireWebhooksEnabled()
  const prisma = await usePrisma()
  const now = new Date()
  const count = await retryFailedDeliveries(prisma, endpoint.id, new Date(now.getTime() - RETRY_FAILED_DAYS * 86_400_000), now)
  if (count > 0) wakeWebhookDispatcher()
  return count
}
