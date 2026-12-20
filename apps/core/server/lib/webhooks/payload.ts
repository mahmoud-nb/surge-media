import type { ApiMedia, ApiTextTrack } from '#shared/schemas/api'
import type { MediaChangeField, MediaCreatedOrigin, MediaDeletedReason, WebhookActor, WebhookEventType } from '#shared/utils/webhooks'
import type { Media } from '../../generated/prisma/client'
import { type ApiMediaRecord, toApiMedia } from '../api/serializers'

/**
 * Corps des messages (.claude/architecture-webhooks.md § 5, WH2, WH7) : `{ type, timestamp, data }` sérialisé une
 * fois, à l'émission ; l'objet média est celui de l'API v1 vu par une clé secrète du projet, **sans aucun lien
 * signé** (média privé : champs d'URL à null). Fonctions pures, testées (tests/webhooks.test.ts).
 */

/** Objet média d'un message : celui de l'API v1, URL nulles pour un média privé. */
export type WebhookMedia = Omit<ApiMedia, 'url' | 'poster' | 'textTracks'> & {
  url: string | null
  poster: (Omit<NonNullable<ApiMedia['poster']>, 'url'> & { url: string | null }) | null
  textTracks: (Omit<ApiTextTrack, 'url'> & { url: string | null })[]
}

/** Objet réduit d'un média qui a quitté le projet (`media.deleted`). */
export interface WebhookDeletedMedia {
  id: string
  kind: string
  version: number
  sourceRef: string | null
  deletedAt: string
}

const SECRET_VIEWER = { type: 'secret' } as const

/**
 * Objet média d'un message. Média privé : sérialisé comme s'il était public (aucune signature calculée, aucun secret
 * de signature requis), puis chaque URL retirée — un lien signé finirait dans les journaux du récepteur et expirerait
 * de toute façon ; le consommateur relit le média par l'API pour en obtenir.
 */
export function toWebhookMedia(record: ApiMediaRecord, base: string): WebhookMedia {
  if (record.visibility !== 'PRIVATE') return toApiMedia(record, base, 0, SECRET_VIEWER)
  const media = toApiMedia({ ...record, visibility: 'PUBLIC' }, base, 0, SECRET_VIEWER)
  return {
    ...media,
    visibility: 'private',
    url: null,
    sources: [],
    streaming: null,
    previewUrl: null,
    urlTemplate: null,
    poster: media.poster ? { ...media.poster, url: null } : null,
    textTracks: media.textTracks.map(track => ({ ...track, url: null })),
    urlExpiresAt: null,
  }
}

export function toWebhookDeletedMedia(media: Pick<Media, 'id' | 'kind' | 'version' | 'sourceRef'>, at: Date): WebhookDeletedMedia {
  return { id: media.id, kind: media.kind.toLowerCase(), version: media.version, sourceRef: media.sourceRef, deletedAt: at.toISOString() }
}

/** Données d'un événement de média (`data`), champs facultatifs omis quand ils ne s'appliquent pas. */
export interface MediaEventData {
  projectId: string
  actor: WebhookActor
  changes?: MediaChangeField[]
  origin?: MediaCreatedOrigin
  reason?: MediaDeletedReason
  error?: { code: string, detail: string | null }
  media: WebhookMedia | WebhookDeletedMedia
}

export interface WebhookTestData {
  projectId: string
  endpointId: string
  actor: WebhookActor
}

/** Corps sérialisé, clés dans l'ordre du standard (`type`, `timestamp`, `data`). */
export function webhookBody(type: WebhookEventType, at: Date, data: MediaEventData | WebhookTestData): string {
  return JSON.stringify({ type, timestamp: at.toISOString(), data })
}

/** `webhook-id` d'un événement : identifiant en base préfixé, stable d'un essai et d'une destination à l'autre. */
export function webhookMessageId(eventId: string): string {
  return `evt_${eventId}`
}
