import {
  type MediaChangeField,
  type MediaCreatedOrigin,
  type MediaDeletedReason,
  normalizeChanges,
  type WebhookActor,
  type WebhookEventType,
  webhookSubscribes,
} from '#shared/utils/webhooks'
import type { Media } from '../../generated/prisma/client'
import { API_MEDIA_INCLUDE } from '../api/serializers'
import { wakeWebhookDispatcher } from './dispatcher'
import { type MediaEventData, toWebhookDeletedMedia, toWebhookMedia, webhookBody } from './payload'
import { backlogExceeded, disableEndpoint } from './queue'
import { useWebhookSettings } from './settings'

/**
 * Émission des événements de médias (.claude/architecture-webhooks.md § 10, WH21) : appelée par le service des
 * médias après une écriture réussie, au même endroit que `mediaChanged`. Rien n'est écrit pour un projet sans
 * destination active abonnée (ni pour la bibliothèque) ; sinon une ligne `WebhookEvent` (corps figé) et une
 * `WebhookDelivery` par destination, par lots de 500 en transactions qui commencent par écrire. Ne lève jamais :
 * l'écriture du média est déjà faite, un échec ici est seulement signalé dans le journal du serveur.
 */

export type MediaEventType = Exclude<WebhookEventType, 'webhook.test'>

export interface MediaEventInput {
  type: MediaEventType
  mediaId: string
  /** Projet notifié (null : bibliothèque, aucun webhook). */
  projectId: string | null
  actor: WebhookActor
  changes?: readonly MediaChangeField[]
  origin?: MediaCreatedOrigin
  reason?: MediaDeletedReason
  error?: { code: string, detail: string | null }
  /** Média qui a quitté le projet (suppression, déplacement) : objet réduit, sans relecture. */
  gone?: Pick<Media, 'id' | 'kind' | 'version' | 'sourceRef'>
}

const BATCH = 500
/** Contrôle du plafond de livraisons en attente : au plus toutes les 30 s par destination et par processus. */
const BACKLOG_CHECK_MS = 30_000
const backlogChecks = new Map<string, number>()

/** Base des URL publiques des messages (sans requête : réglage de l'installation). */
export function webhookBaseUrl(): string {
  const { siteUrl, media } = useRuntimeConfig()
  return String(media?.publicUrl || siteUrl || '').replace(/\/+$/, '')
}

/** Destinations qui ont dépassé le plafond : désactivées (raison `backlog`), retirées de l'envoi. */
async function overflowing(endpointIds: readonly string[]): Promise<Set<string>> {
  const prisma = await usePrisma()
  const now = Date.now()
  const blocked = new Set<string>()
  for (const id of endpointIds) {
    if (now - (backlogChecks.get(id) ?? 0) < BACKLOG_CHECK_MS) continue
    backlogChecks.set(id, now)
    if (!await backlogExceeded(prisma, id)) continue
    blocked.add(id)
    const endpoint = await prisma.webhookEndpoint.findUnique({ where: { id }, select: { projectId: true, url: true } })
    if (await disableEndpoint(prisma, id, 'backlog', new Date()) && endpoint) {
      await recordSystemAudit({ action: 'webhook.disabled', projectId: endpoint.projectId, targetType: 'webhook', targetId: id, data: { label: endpoint.url, reason: 'backlog' } })
    }
  }
  return blocked
}

export async function emitMediaEvents(inputs: readonly MediaEventInput[]): Promise<void> {
  try {
    if (!useWebhookSettings().enabled) return
    const relevant = inputs.filter(input => input.projectId)
    if (relevant.length === 0) return
    const prisma = await usePrisma()
    const projectIds = [...new Set(relevant.map(input => input.projectId!))]
    const endpoints = await prisma.webhookEndpoint.findMany({ where: { projectId: { in: projectIds }, enabled: true }, select: { id: true, projectId: true, events: true } })
    if (endpoints.length === 0) return

    const planned = relevant
      .map(input => ({ input, targets: endpoints.filter(endpoint => endpoint.projectId === input.projectId && webhookSubscribes(endpoint.events, input.type)).map(endpoint => endpoint.id) }))
      .filter(item => item.targets.length > 0)
    if (planned.length === 0) return
    const blocked = await overflowing([...new Set(planned.flatMap(item => item.targets))])

    const toRead = [...new Set(planned.filter(item => !item.input.gone).map(item => item.input.mediaId))]
    const records = toRead.length ? await prisma.media.findMany({ where: { id: { in: toRead } }, include: API_MEDIA_INCLUDE }) : []
    const byId = new Map(records.map(record => [record.id, record]))
    const base = webhookBaseUrl()
    const now = new Date()

    const rows = planned.flatMap(({ input, targets }) => {
      const endpointIds = targets.filter(id => !blocked.has(id))
      if (endpointIds.length === 0) return []
      const record = input.gone ? null : byId.get(input.mediaId)
      if (!input.gone && !record) return [] // supprimé entre l'écriture et l'émission
      const data: MediaEventData = {
        projectId: input.projectId!,
        actor: input.actor,
        ...(input.changes ? { changes: normalizeChanges(input.changes) } : {}),
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.error ? { error: input.error } : {}),
        media: input.gone ? toWebhookDeletedMedia(input.gone, now) : toWebhookMedia(record!, base),
      }
      return [{ projectId: input.projectId!, type: input.type, mediaId: input.mediaId, payload: webhookBody(input.type, now, data), endpointIds }]
    })
    for (let start = 0; start < rows.length; start += BATCH) {
      await prisma.$transaction(rows.slice(start, start + BATCH).map(row => prisma.webhookEvent.create({
        data: {
          projectId: row.projectId,
          type: row.type,
          mediaId: row.mediaId,
          payload: row.payload,
          deliveries: { create: row.endpointIds.map(endpointId => ({ endpointId, runAfter: now })) },
        },
        select: { id: true },
      })))
    }
    if (rows.length > 0) wakeWebhookDispatcher()
  }
  catch (error) {
    console.error('[surge-media] Webhooks : événements non enregistrés.', error)
  }
}
