import { describe, expect, it, vi } from 'vitest'
import { createRateLimiter } from '../server/rate-limit'
import {
  clientAddress,
  createTokenHandler,
  normalizeOrigin,
  PUBLIC_RATE_LIMITS,
  readTokenConfig,
  type TokenServerConfig,
} from '../server/tokens'

const ORIGIN = 'https://playground.example.com'

const ENV = {
  SURGE_BASE_URL: 'https://demo.example.com',
  SURGE_PROJECT_ID: 'cmproject',
  SURGE_SECRET_KEY: 'sm_sk_secret',
  PLAYGROUND_ORIGIN: `${ORIGIN}/`,
  PLAYGROUND_UPLOAD_FOLDER_ID: 'cmfolder',
}

function config(overrides: Partial<TokenServerConfig> = {}): TokenServerConfig {
  const { config } = readTokenConfig(ENV, { rateLimits: PUBLIC_RATE_LIMITS })
  return { ...config!, ...overrides }
}

const TOKEN = { token: 'sm_dt_x', expiresAt: '2026-12-09T12:15:00.000Z', scopes: ['project:read', 'media:read'] }

function request(overrides: Partial<{ method: string, origin: string | undefined, address: string, body: string }> = {}) {
  return { method: 'POST', origin: ORIGIN, address: '203.0.113.7', body: '', ...overrides }
}

describe('readTokenConfig', () => {
  it('lit les variables et normalise l\'origine', () => {
    const { config, missing } = readTokenConfig(ENV, { rateLimits: null })
    expect(missing).toEqual([])
    expect(config).toMatchObject({ origin: ORIGIN, uploadFolderId: 'cmfolder', uploadMaxFiles: 5, rateLimits: null })
  })

  it('nomme les variables manquantes sans en citer la valeur', () => {
    const { config, missing } = readTokenConfig({ ...ENV, SURGE_SECRET_KEY: ' ', PLAYGROUND_ORIGIN: undefined }, { rateLimits: null })
    expect(config).toBeNull()
    expect(missing).toEqual(['SURGE_SECRET_KEY', 'PLAYGROUND_ORIGIN'])
  })

  it('refuse une origine qui n\'est pas une adresse HTTP', () => {
    expect(readTokenConfig({ ...ENV, PLAYGROUND_ORIGIN: 'ftp://x' }, { rateLimits: null }).missing).toEqual(['PLAYGROUND_ORIGIN'])
    expect(normalizeOrigin('http://localhost:5173/page?x')).toBe('http://localhost:5173')
    expect(normalizeOrigin('pas une adresse')).toBeNull()
  })
})

describe('clientAddress', () => {
  it('ne croit X-Forwarded-For que derrière un mandataire local', () => {
    expect(clientAddress('198.51.100.1', '203.0.113.7')).toBe('198.51.100.1')
    expect(clientAddress('127.0.0.1', '10.0.0.1, 203.0.113.7')).toBe('203.0.113.7')
    expect(clientAddress('::ffff:127.0.0.1', ['203.0.113.7'])).toBe('203.0.113.7')
    expect(clientAddress('::1', undefined)).toBe('::1')
  })
})

describe('createTokenHandler', () => {
  it('émet un jeton de lecture lié à l\'origine, sans exposer la clé', async () => {
    const issue = vi.fn().mockResolvedValue(TOKEN)
    const response = await createTokenHandler(config(), { issue })(request())
    expect(response.status).toBe(201)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(response.body)).toEqual(TOKEN)
    expect(response.body).not.toContain('sm_sk_')
    expect(issue).toHaveBeenCalledWith(expect.objectContaining({
      scopes: ['project:read', 'media:read'],
      expiresIn: 900,
      subject: 'playground',
      origin: ORIGIN,
    }))
    expect(issue.mock.calls[0]![0]).not.toHaveProperty('upload')
  })

  it('émet un jeton d\'envoi plafonné, dans le dossier imposé', async () => {
    const issue = vi.fn().mockResolvedValue(TOKEN)
    await createTokenHandler(config(), { issue })(request({ body: '{"purpose":"upload"}' }))
    expect(issue).toHaveBeenCalledWith(expect.objectContaining({
      scopes: ['project:read', 'media:read', 'media:upload'],
      upload: { maxFiles: 5, maxSize: 50 * 1024 * 1024, folderId: 'cmfolder' },
    }))
  })

  it('n\'accorde l\'envoi avec l\'écriture des dossiers qu\'en mode local', async () => {
    const issue = vi.fn().mockResolvedValue(TOKEN)
    const manage = request({ body: '{"purpose":"manage"}' })
    expect((await createTokenHandler(config(), { issue })(manage)).status).toBe(400)
    expect(issue).not.toHaveBeenCalled()
    const local = readTokenConfig(ENV, { rateLimits: null, manage: true }).config
    expect((await createTokenHandler(local, { issue })(manage)).status).toBe(201)
    expect(issue.mock.calls[0]![0].scopes).toEqual(['project:read', 'media:read', 'media:upload', 'media:write'])
  })

  it('refuse les autres méthodes, origines et objets', async () => {
    const issue = vi.fn().mockResolvedValue(TOKEN)
    const handle = createTokenHandler(config(), { issue })
    expect((await handle(request({ method: 'GET' }))).status).toBe(405)
    expect((await handle(request({ origin: undefined }))).status).toBe(403)
    expect((await handle(request({ origin: 'https://evil.example.com' }))).status).toBe(403)
    expect((await handle(request({ body: '{"purpose":"write"}' }))).status).toBe(400)
    expect((await handle(request({ body: '[1]' }))).status).toBe(400)
    expect((await handle(request({ body: 'pas du JSON' }))).status).toBe(400)
    expect(issue).not.toHaveBeenCalled()
  })

  it('répond 503 en nommant les variables manquantes', async () => {
    const response = await createTokenHandler(null, { missing: ['SURGE_SECRET_KEY'] })(request())
    expect(response.status).toBe(503)
    expect(JSON.parse(response.body)).toEqual({ error: 'NOT_CONFIGURED', missing: ['SURGE_SECRET_KEY'] })
  })

  it('limite le débit par adresse IP et par objet', async () => {
    let now = 0
    const issue = vi.fn().mockResolvedValue(TOKEN)
    const handle = createTokenHandler(config(), { issue, now: () => now })
    for (let i = 0; i < 5; i++) expect((await handle(request({ body: '{"purpose":"upload"}' }))).status).toBe(201)
    const refused = await handle(request({ body: '{"purpose":"upload"}' }))
    expect(refused.status).toBe(429)
    expect(refused.headers['retry-after']).toBe('3600')
    // Une autre adresse, ou la lecture, ne sont pas touchées.
    expect((await handle(request({ body: '{"purpose":"upload"}', address: '203.0.113.8' }))).status).toBe(201)
    expect((await handle(request())).status).toBe(201)
    now = 60 * 60_000
    expect((await handle(request({ body: '{"purpose":"upload"}' }))).status).toBe(201)
  })

  it('sans limites (mode local), ne compte rien', async () => {
    const handle = createTokenHandler(config({ rateLimits: null }), { issue: vi.fn().mockResolvedValue(TOKEN) })
    for (let i = 0; i < 40; i++) expect((await handle(request())).status).toBe(201)
  })

  it('relaie le code d\'erreur du core, jamais le détail', async () => {
    const { SurgeApiError } = await import('../../../packages/client/src/server')
    const issue = vi.fn().mockRejectedValue(new SurgeApiError({ status: 403, code: 'ORIGIN_NOT_ALLOWED', detail: 'secret detail' }))
    const response = await createTokenHandler(config(), { issue })(request())
    expect(response.status).toBe(403)
    expect(JSON.parse(response.body)).toEqual({ error: 'ORIGIN_NOT_ALLOWED' })
    const network = await createTokenHandler(config(), { issue: vi.fn().mockRejectedValue(new SurgeApiError({ status: 0, code: 'NETWORK_ERROR' })) })(request())
    expect(network.status).toBe(502)
    const unknown = await createTokenHandler(config(), { issue: vi.fn().mockRejectedValue(new Error('boom')) })(request())
    expect(JSON.parse(unknown.body)).toEqual({ error: 'UPSTREAM_ERROR' })
  })
})

describe('createRateLimiter', () => {
  it('fenêtre glissante et délai avant la prochaine demande', () => {
    let now = 0
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000 }, () => now)
    expect(limiter.take('a').allowed).toBe(true)
    now = 4000
    expect(limiter.take('a').allowed).toBe(true)
    now = 5000
    expect(limiter.take('a')).toEqual({ allowed: false, retryAfter: 5 })
    now = 10_000
    expect(limiter.take('a').allowed).toBe(true)
  })

  it('oublie les clés inactives', () => {
    let now = 0
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 }, () => now)
    for (let i = 0; i < 499; i++) limiter.take(`k${i}`)
    expect(limiter.size).toBe(499)
    now = 5000
    limiter.take('last')
    expect(limiter.size).toBe(1)
  })
})
