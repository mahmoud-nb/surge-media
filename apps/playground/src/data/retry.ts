import { isSurgeApiError } from '@surge-media/client'

/** Délais des nouveaux essais automatiques quand le serveur ne répond pas (secondes), puis bouton « Réessayer ». */
export const RETRY_DELAYS = [5, 10, 20] as const

/**
 * Le serveur ne répond pas (réseau, 502, 503, 504) : la démo redémarre peut-être (toutes les 2 heures, 10 à 20 s).
 * Les autres erreurs (clé refusée, origine non autorisée…) ne se règlent pas en réessayant.
 */
export function isUnreachable(error: unknown): boolean {
  if (isSurgeApiError(error)) return error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504
  return error instanceof TypeError
}

/** Délai du prochain essai automatique après `failures` échecs consécutifs, ou null s'il n'y en a plus. */
export function nextRetryDelay(failures: number): number | null {
  return RETRY_DELAYS[failures - 1] ?? null
}
