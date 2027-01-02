import { API_ERRORS, type ApiErrorCode } from '#shared/utils/api'

/**
 * Erreur d'un envoi reprenable : statut du catalogue de l'API et code dans `data.code`, lu tel quel par
 * l'administration et converti en problème RFC 9457 par l'API v1 (`toProblem`).
 */
export function uploadError(code: ApiErrorCode, details: Record<string, unknown> = {}) {
  return createError({ statusCode: API_ERRORS[code].status, statusMessage: code, data: { code, ...details } })
}

/** Requête mal formée (en-tête, taille d'un morceau) : erreur du client, l'envoi reste ouvert. */
export function invalidPiece(detail: string) {
  return uploadError('INVALID_REQUEST', { detail })
}

/** Place manquante pour les morceaux : se libère à la fin ou à l'expiration d'autres envois. */
export function storageFullError() {
  return uploadError('UPLOAD_STORAGE_FULL', { retryAfter: 60 })
}

/** Disque plein, directement ou dans la cause d'une erreur du stockage. */
export function isDiskFull(error: unknown): boolean {
  const { code, cause } = (error ?? {}) as { code?: string, cause?: { code?: string } }
  return code === 'ENOSPC' || cause?.code === 'ENOSPC'
}

/** Code métier d'une erreur (`data.code`), ou null. */
export function errorCodeOf(error: unknown): string | null {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code
  return typeof code === 'string' ? code : null
}

/**
 * Une erreur de fin d'envoi ferme-t-elle la session ? Oui pour un refus qu'un nouvel essai rendrait à l'identique
 * (type, dimensions, empreinte, dossier disparu…). Non pour ce qui passe : file des images pleine, stockage ou base
 * injoignable, panne inattendue, et un remplacement concurrent (le suivant part de la version à jour).
 */
export function isClosingError(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode
  const code = errorCodeOf(error)
  if (typeof status !== 'number' || !code) return false
  return status >= 400 && status < 500 && status !== 408 && status !== 429 && code !== 'VERSION_CONFLICT'
}
