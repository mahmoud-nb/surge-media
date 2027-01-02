import { resolve } from 'node:path'
import { UPLOAD_CHUNK_SIZE, UPLOAD_STAGING_MAX_DEFAULT } from '#shared/utils/uploads'
import { log, type LogFunction } from '../log'

/** Réglages des envois reprenables (NUXT_MEDIA_UPLOAD_CHUNK_SIZE, _STAGING_ROOT, _STAGING_MAX). */
export interface UploadSessionSettings {
  /** Taille maximale d'un morceau, en octets, annoncée aux clients. */
  chunkSize: number
  /** Dossier local des morceaux ; null : le stockage des médias, commun à toutes les instances. */
  stagingRoot: string | null
  /** Volume total des morceaux en attente, en octets. */
  stagingMax: number
}

/** Valeurs configurées → réglages valides (fonction pure, testée) ; valeur hors bornes : bornée ou défaut, avec un avertissement. */
export function resolveUploadSessionSettings(
  raw: { uploadChunkSize?: unknown, uploadStagingRoot?: unknown, uploadStagingMax?: unknown } = {},
  warn: LogFunction = () => {},
): UploadSessionSettings {
  const size = (value: unknown, name: string, bounds: { min: number, max: number, default: number }): number => {
    if (value === undefined || value === null || value === '') return bounds.default
    const number = Number(value)
    const valid = Number.isSafeInteger(number) && number > 0
    const used = valid ? Math.min(bounds.max, Math.max(bounds.min, number)) : bounds.default
    if (used !== number) warn('config.upload_session.adjusted', { name, value: String(value), used })
    return used
  }
  const root = typeof raw.uploadStagingRoot === 'string' ? raw.uploadStagingRoot.trim() : ''
  const chunkSize = size(raw.uploadChunkSize, 'NUXT_MEDIA_UPLOAD_CHUNK_SIZE', UPLOAD_CHUNK_SIZE)
  return {
    chunkSize,
    stagingRoot: root ? resolve(root) : null,
    stagingMax: size(raw.uploadStagingMax, 'NUXT_MEDIA_UPLOAD_STAGING_MAX', { min: chunkSize, max: Number.MAX_SAFE_INTEGER, default: UPLOAD_STAGING_MAX_DEFAULT }),
  }
}

let cached: UploadSessionSettings | undefined

/** Réglages de l'installation (runtimeConfig.media), lus une fois par processus. */
export function useUploadSessionSettings(): UploadSessionSettings {
  cached ??= resolveUploadSessionSettings(useRuntimeConfig().media as Record<string, unknown>, log.warn)
  return cached
}
