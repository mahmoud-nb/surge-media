import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getProjectState: vi.fn(async (id: string) => id === 'cmprojet01' ? { id, origins: [{ origin: 'https://shop.example.org' }] } : null) }))
vi.mock('../server/lib/projects/state', () => ({ getProjectState: mocks.getProjectState }))
vi.mock('../server/lib/analytics/api', () => ({ trackApiCall: () => {} }))
vi.mock('../server/lib/api/context', () => ({ authenticateApiRequest: async () => { throw new Error('non authentifié') } }))
vi.mock('../server/lib/api/problem', () => ({ sendProblem: () => 'problème' }))
vi.mock('#shared/utils/origins', () => ({ isOriginAllowed: (origin: string, allowed: { origin: string }[]) => allowed.some(item => item.origin === origin) }))

describe('entrée de l\'API v1 : identifiant de projet de l\'URL', () => {
  const headers: Record<string, unknown> = {}
  let handler: (event: unknown) => Promise<unknown>

  beforeAll(async () => {
    vi.stubGlobal('defineEventHandler', (value: unknown) => value)
    vi.stubGlobal('getRequestHeader', (event: { origin?: string }, name: string) => name === 'origin' ? event.origin : undefined)
    vi.stubGlobal('setResponseHeader', (_: unknown, name: string, value: unknown) => { headers[name] = value })
    vi.stubGlobal('setResponseHeaders', (_: unknown, values: object) => Object.assign(headers, values))
    vi.stubGlobal('appendResponseHeader', (_: unknown, name: string, value: unknown) => { headers[name] = value })
    handler = (await import('../server/middleware/api-v1')).default as never
  })
  afterAll(() => vi.unstubAllGlobals())
  beforeEach(() => {
    for (const name of Object.keys(headers)) Reflect.deleteProperty(headers, name)
    mocks.getProjectState.mockClear()
  })

  const get = (path: string, origin?: string) => handler({ path, method: 'GET', origin, context: {} })

  it('mal encodé : refusé comme un projet inconnu, sans erreur ni lecture', async () => {
    for (const id of ['%', '%E0%A4%A', '%zz']) expect(await get(`/api/v1/projects/${id}/media`, 'https://shop.example.org')).toBe('problème')
    expect(mocks.getProjectState).not.toHaveBeenCalled()
    expect(headers['Access-Control-Allow-Origin']).toBeUndefined()
    expect(headers.Vary).toBe('Origin')
  })

  it('bien encodé : origine du projet autorisée', async () => {
    await get('/api/v1/projects/cmprojet01/media', 'https://shop.example.org')
    expect(headers['Access-Control-Allow-Origin']).toBe('https://shop.example.org')
    await get('/api/v1/projects/cmprojet%30%31/media', 'https://shop.example.org')
    expect(mocks.getProjectState).toHaveBeenLastCalledWith('cmprojet01')
  })
})
