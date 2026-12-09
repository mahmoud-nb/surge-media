/**
 * Débit par clé (adresse IP) en fenêtre glissante, en mémoire : `limit` demandes par `windowMs`. Les clés sans
 * demande récente sont retirées régulièrement, pour que la mémoire reste bornée. Aucune donnée n'est écrite.
 */

export interface RateRule {
  limit: number
  windowMs: number
}

export type RateVerdict = { allowed: true } | { allowed: false, retryAfter: number }

export interface RateLimiter {
  /** Compte une demande ; refusée (avec le délai en secondes) si la limite est atteinte. */
  take: (key: string) => RateVerdict
  /** Nombre de clés suivies (tests). */
  readonly size: number
}

const SWEEP_EVERY = 500

export function createRateLimiter(rule: RateRule, now: () => number = Date.now): RateLimiter {
  const hits = new Map<string, number[]>()
  let calls = 0

  function recent(key: string, at: number): number[] {
    const list = (hits.get(key) ?? []).filter(time => at - time < rule.windowMs)
    if (list.length === 0) hits.delete(key)
    else hits.set(key, list)
    return list
  }

  function sweep(at: number) {
    for (const key of [...hits.keys()]) recent(key, at)
  }

  return {
    take(key) {
      const at = now()
      if (++calls % SWEEP_EVERY === 0) sweep(at)
      const list = recent(key, at)
      if (list.length >= rule.limit) {
        const retryAfter = Math.max(1, Math.ceil((list[0]! + rule.windowMs - at) / 1000))
        return { allowed: false, retryAfter }
      }
      hits.set(key, [...list, at])
      return { allowed: true }
    },
    get size() {
      return hits.size
    },
  }
}
