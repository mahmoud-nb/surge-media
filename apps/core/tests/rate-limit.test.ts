import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRateLimiter } from '../server/utils/rate-limit'

const MINUTE = 60_000

describe('limiteur à fenêtre fixe', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 22) })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Vérification de mot de passe simulée (20 ms), comme argon2 hors du fil principal. */
  function attempts(limiter: ReturnType<typeof createRateLimiter>, correct: boolean) {
    const seen = { verified: 0, refused: 0 }
    const attempt = async (key = 'a@example.test') => {
      if (await limiter.begin(key) > 0) {
        seen.refused++
        return
      }
      seen.verified++
      await new Promise(resolve => setTimeout(resolve, 20))
      limiter.end(key, !correct)
      if (correct) limiter.reset(key)
    }
    return { seen, attempt }
  }

  it('échecs l\'un après l\'autre : refus au-delà de la limite, jusqu\'à la fin de la fenêtre', () => {
    const limiter = createRateLimiter({ max: 2, windowMs: MINUTE })
    limiter.hit('k')
    expect(limiter.retryAfter('k')).toBe(0)
    limiter.hit('k')
    expect(limiter.retryAfter('k')).toBe(60)
    expect(limiter.retryAfter('autre')).toBe(0)
    vi.advanceTimersByTime(MINUTE)
    expect(limiter.retryAfter('k')).toBe(0)
  })

  it('rafale d\'essais faux simultanés : pas un de plus que la limite', async () => {
    const limiter = createRateLimiter({ max: 5, windowMs: 15 * MINUTE })
    const { seen, attempt } = attempts(limiter, false)
    const all = Promise.all(Array.from({ length: 300 }, () => attempt()))
    await vi.runAllTimersAsync()
    await all
    expect(seen).toEqual({ verified: 5, refused: 295 })
    expect(await limiter.begin('a@example.test')).toBeGreaterThan(0)
  })

  it('connexions simultanées réussies : toutes acceptées, chacune à son tour', async () => {
    const limiter = createRateLimiter({ max: 5, windowMs: 15 * MINUTE })
    const { seen, attempt } = attempts(limiter, true)
    const all = Promise.all(Array.from({ length: 40 }, () => attempt()))
    await vi.runAllTimersAsync()
    await all
    expect(seen).toEqual({ verified: 40, refused: 0 })
    expect(limiter.retryAfter('a@example.test')).toBe(0)
  })

  it('échecs déjà comptés : seules les places restantes sont ouvertes ; les autres clés ne sont pas concernées', async () => {
    const limiter = createRateLimiter({ max: 5, windowMs: 15 * MINUTE })
    for (let i = 0; i < 3; i++) limiter.hit('a@example.test')
    const { seen, attempt } = attempts(limiter, false)
    const all = Promise.all([...Array.from({ length: 10 }, () => attempt()), attempt('b@example.test')])
    await vi.runAllTimersAsync()
    await all
    expect(seen).toEqual({ verified: 3, refused: 8 })
  })

  it('essai rendu sans être compté (erreur du serveur) : la place est libérée', async () => {
    const limiter = createRateLimiter({ max: 1, windowMs: MINUTE })
    expect(await limiter.begin('k')).toBe(0)
    const next = limiter.begin('k')
    limiter.end('k', false)
    expect(await next).toBe(0)
    limiter.end('k', true)
    expect(await limiter.begin('k')).toBe(60)
  })
})
