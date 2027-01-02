/**
 * Envois reprenables (.claude/architecture-resumable-uploads.md) : réglages, en-têtes et états partagés par le
 * serveur, l'administration et les tests. Le vocabulaire des en-têtes (`Upload-Offset`, `Upload-Complete`,
 * `Upload-Limit`, `application/partial-upload`) est celui du brouillon IETF « Resumable Uploads for HTTP », dont
 * l'API n'annonce pas la conformité (ER1).
 */

const MIB = 1024 * 1024

/** Taille d'un morceau (NUXT_MEDIA_UPLOAD_CHUNK_SIZE) ; 95 Mio passent encore sous la limite de 100 Mo de Cloudflare. */
export const UPLOAD_CHUNK_SIZE = { min: MIB, max: 95 * MIB, default: 16 * MIB } as const
/** Volume total des envois en attente (NUXT_MEDIA_UPLOAD_STAGING_MAX). */
export const UPLOAD_STAGING_MAX_DEFAULT = 10 * 1024 * MIB
/** Morceau coupé gardé à partir de cette taille ; taille minimale d'un morceau entier, sauf le dernier. */
export const UPLOAD_PIECE_MIN = 64 * 1024
/** Envoi oublié, ou relu après sa fin : durée depuis la dernière donnée reçue. */
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60_000
/** Envois ouverts : par compte ou sujet final, et par identifiant d'API. */
export const UPLOAD_SESSIONS_MAX = { owner: 20, token: 100 } as const

export const PARTIAL_UPLOAD_TYPE = 'application/partial-upload'

/** États d'un envoi tels qu'exposés (valeurs en minuscules). */
export const UPLOAD_STATUSES = ['receiving', 'completing', 'completed', 'failed'] as const
export type UploadStatusName = (typeof UPLOAD_STATUSES)[number]

/** `Upload-Offset` : entier positif ou nul (RFC 9651), ou null si absent ou invalide. */
export function parseUploadOffset(value: string | undefined): number | null {
  if (!value || !/^\d{1,15}$/.test(value.trim())) return null
  return Number(value)
}

/** `Upload-Complete` : booléen RFC 9651 (`?1`, `?0`) ; absent = false ; null si invalide. */
export function parseUploadComplete(value: string | undefined): boolean | null {
  const text = value?.trim()
  if (!text || text === '?0') return false
  return text === '?1' ? true : null
}

/** `Upload-Limit` : bornes d'un morceau, et durée restante (s) avant l'expiration de l'envoi. */
export function formatUploadLimit(limit: { chunkSize: number, maxAge?: number }): string {
  const parts = [`max-append-size=${limit.chunkSize}`, `min-append-size=${UPLOAD_PIECE_MIN}`]
  if (limit.maxAge !== undefined) parts.push(`max-age=${Math.max(0, Math.floor(limit.maxAge))}`)
  return parts.join(', ')
}
