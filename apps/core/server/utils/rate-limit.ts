interface Bucket {
  count: number
  resetAt: number
}

/** Vérifications en cours d'une clé, et essais qui attendent une place. */
interface Running {
  count: number
  waiters: (() => void)[]
}

export interface RateLimiter {
  /** Secondes à attendre si la limite est atteinte, 0 sinon. */
  retryAfter: (key: string) => number
  hit: (key: string) => void
  reset: (key: string) => void
  /**
   * Réserve un essai **avant** une vérification asynchrone (mot de passe) : 0 si l'essai est accepté, à clore par
   * `end`, sinon les secondes à attendre. Des essais envoyés ensemble ne passent donc jamais plus nombreux que la
   * limite : tant que ceux en cours peuvent l'atteindre, les suivants attendent leur résultat au lieu d'être refusés
   * à tort (connexions simultanées réussies d'un même compte).
   */
  begin: (key: string) => Promise<number>
  /** Clôt un essai réservé par `begin` ; `failed` : compté comme échec. */
  end: (key: string, failed: boolean) => void
}

/**
 * Limiteur à fenêtre fixe (`max` ≥ 1), en mémoire du processus. Suffisant pour une instance
 * unique ; un déploiement multi-instances devra partager l'état (Redis via unstorage).
 */
export function createRateLimiter(options: { max: number, windowMs: number }): RateLimiter {
  const buckets = new Map<string, Bucket>()
  const running = new Map<string, Running>()

  function current(key: string, now = Date.now()): Bucket | undefined {
    const bucket = buckets.get(key)
    if (bucket && bucket.resetAt <= now) {
      buckets.delete(key)
      return undefined
    }
    return bucket
  }

  function retryAfter(key: string): number {
    const bucket = current(key)
    return bucket && bucket.count >= options.max ? Math.ceil((bucket.resetAt - Date.now()) / 1000) : 0
  }

  function hit(key: string): void {
    const now = Date.now()
    const bucket = current(key, now)
    if (bucket) bucket.count++
    else buckets.set(key, { count: 1, resetAt: now + options.windowMs })
    // Purge opportuniste des fenêtres expirées pour borner la mémoire.
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
    }
  }

  /** Places libres : échecs comptés et vérifications en cours ne dépassent jamais la limite. */
  function free(key: string, state: Running): number {
    return options.max - (current(key)?.count ?? 0) - state.count
  }

  return {
    retryAfter,
    hit,
    reset(key) {
      buckets.delete(key)
    },
    async begin(key) {
      for (;;) {
        const wait = retryAfter(key)
        if (wait > 0) return wait
        let state = running.get(key)
        if (!state) running.set(key, state = { count: 0, waiters: [] })
        if (free(key, state) > 0) {
          state.count++
          return 0
        }
        const { waiters } = state
        await new Promise<void>(resolve => waiters.push(resolve))
      }
    },
    end(key, failed) {
      if (failed) hit(key)
      const state = running.get(key)
      if (!state) return
      state.count--
      // Limite atteinte : tous ceux qui attendent sont refusés ; sinon, autant de réveils que de places.
      const woken = state.waiters.splice(0, retryAfter(key) > 0 ? state.waiters.length : Math.max(0, free(key, state)))
      if (state.count === 0 && state.waiters.length === 0) running.delete(key)
      for (const wake of woken) wake()
    },
  }
}
