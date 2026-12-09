import { SurgeApiError } from '@surge-media/client'
import { describe, expect, it } from 'vitest'
import { isUnreachable, nextRetryDelay } from '../src/data/retry'
import { nextDemoReset } from '../src/lib/demo'

const at = (iso: string) => Date.parse(iso)

describe('nextDemoReset', () => {
  it('créneau suivant, aligné sur minuit UTC', () => {
    expect(nextDemoReset(at('2026-12-09T13:05:00Z'), 120)).toBe(at('2026-12-09T14:00:00Z'))
    expect(nextDemoReset(at('2026-12-09T23:59:00Z'), 120)).toBe(at('2026-12-10T00:00:00Z'))
  })

  it('pile sur un créneau : le suivant', () => {
    expect(nextDemoReset(at('2026-12-09T14:00:00Z'), 120)).toBe(at('2026-12-09T16:00:00Z'))
  })

  it('intervalle qui ne divise pas la journée : dernier créneau à minuit', () => {
    // 7 h : 00:00, 07:00, 14:00, 21:00, puis minuit (et non 04:00 le lendemain).
    expect(nextDemoReset(at('2026-12-09T22:00:00Z'), 420)).toBe(at('2026-12-10T00:00:00Z'))
    expect(nextDemoReset(at('2026-12-09T15:00:00Z'), 420)).toBe(at('2026-12-09T21:00:00Z'))
  })
})

describe('nouveaux essais du catalogue', () => {
  it('seulement quand le serveur ne répond pas', () => {
    expect(isUnreachable(new SurgeApiError({ status: 0, code: 'NETWORK_ERROR' }))).toBe(true)
    expect(isUnreachable(new SurgeApiError({ status: 502, code: 'BAD_GATEWAY' }))).toBe(true)
    expect(isUnreachable(new SurgeApiError({ status: 503, code: 'SERVICE_UNAVAILABLE' }))).toBe(true)
    expect(isUnreachable(new SurgeApiError({ status: 403, code: 'ORIGIN_NOT_ALLOWED' }))).toBe(false)
    expect(isUnreachable(new TypeError('Failed to fetch'))).toBe(true)
    expect(isUnreachable(new Error('autre'))).toBe(false)
  })

  it('à 5, 10 puis 20 s, puis plus', () => {
    expect([1, 2, 3, 4].map(nextRetryDelay)).toEqual([5, 10, 20, null])
  })
})
