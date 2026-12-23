import { HTTP_ERROR_WINDOW_MINUTES } from '#shared/utils/ops-alerts'

/**
 * Réponses de ce processus sur les 10 dernières minutes, pour l'alerte `http.errors` : deux compteurs par minute, en
 * mémoire. Alimenté par server/middleware/0.metrics.ts à la fermeture de chaque réponse.
 */

const MINUTE_MS = 60_000

export interface HttpErrorCounter {
  record: (status: number, now?: number) => void
  read: (now?: number) => { requests: number, errors: number }
}

export function createHttpErrorCounter(): HttpErrorCounter {
  // Une case par minute, réutilisée 10 minutes plus tard ; `minute` dit si elle date encore de la fenêtre.
  const slots = Array.from({ length: HTTP_ERROR_WINDOW_MINUTES }, () => ({ minute: -1, requests: 0, errors: 0 }))
  return {
    record(status, now = Date.now()) {
      const minute = Math.floor(now / MINUTE_MS)
      const slot = slots[minute % HTTP_ERROR_WINDOW_MINUTES]!
      if (slot.minute !== minute) {
        slot.minute = minute
        slot.requests = 0
        slot.errors = 0
      }
      slot.requests++
      if (status >= 500) slot.errors++
    },
    read(now = Date.now()) {
      const oldest = Math.floor(now / MINUTE_MS) - HTTP_ERROR_WINDOW_MINUTES
      const total = { requests: 0, errors: 0 }
      for (const slot of slots) {
        if (slot.minute <= oldest) continue
        total.requests += slot.requests
        total.errors += slot.errors
      }
      return total
    },
  }
}

const counter = createHttpErrorCounter()

/** Compteur de ce processus. */
export function useHttpErrorCounter(): HttpErrorCounter {
  return counter
}
