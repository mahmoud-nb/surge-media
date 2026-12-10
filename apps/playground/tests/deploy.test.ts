import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentSecurityPolicy, IMMUTABLE_CACHE, securityHeaders } from '../server/headers'
import { createStaticHandler, resolveStaticPath } from '../server/static'
import { tokenError } from '../src/data/clients'

const DEMO = 'https://demo.usesurgemedia.com'
const caddyfile = readFileSync(new URL('../deploy/Caddyfile', import.meta.url), 'utf8')

describe('en-têtes de sécurité', () => {
  it('le Caddyfile envoie exactement les en-têtes de server/headers.ts', () => {
    for (const [name, value] of Object.entries(securityHeaders(DEMO))) {
      expect(caddyfile, name).toContain(`\t\t${name} "${value}"`)
    }
    expect(caddyfile).toContain(`header Cache-Control "${IMMUTABLE_CACHE}"`)
    expect(caddyfile).toContain('reverse_proxy 127.0.0.1:3300')
  })

  it('CSP : l’installation SurgeMedia pour les médias et l’API, rien en ligne', () => {
    const csp = contentSecurityPolicy(`${DEMO}/api/v1`)
    expect(csp).toContain(`img-src 'self' data: blob: ${DEMO};`)
    expect(csp).toContain(`media-src 'self' blob: ${DEMO};`)
    expect(csp).toContain(`connect-src 'self' ${DEMO};`)
    expect(csp).not.toContain('unsafe-inline')
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).toContain(`frame-ancestors 'self'`)
  })
})

describe('fichiers construits (vérification locale)', () => {
  let root: string
  let server: Server
  let base: string

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'playground-dist-'))
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>')
    writeFileSync(join(root, 'preview.html'), '<!doctype html><title>preview</title>')
    writeFileSync(join(root, 'assets', 'index-abc.js'), 'export {}')
    writeFileSync(join(root, 'robots.txt'), 'User-agent: *')
    const handler = createStaticHandler(root, securityHeaders(DEMO))
    server = createServer((request, response) => void handler(request, response))
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise(done => server.close(done))
    rmSync(root, { recursive: true, force: true })
  })

  it('chemins hors du dossier refusés', () => {
    expect(resolveStaticPath(root, '/../secret')).toBe(null)
    expect(resolveStaticPath(root, '/%2e%2e/secret')).toBe(null)
    expect(resolveStaticPath(root, '/a%00b')).toBe(null)
    expect(resolveStaticPath(root, '/%E0%A4%A')).toBe(null)
    expect(resolveStaticPath(root, '/assets/index-abc.js')).toBe(join(root, 'assets', 'index-abc.js'))
  })

  it('adresses de l’application → index.html, revalidé, avec la CSP', async () => {
    const response = await fetch(`${base}/fr/images/sm-picture?media=x`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<title>app</title>')
    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(response.headers.get('content-security-policy')).toBe(contentSecurityPolicy(DEMO))
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })

  it('fichiers existants servis tels quels ; /assets/ en cache un an', async () => {
    const preview = await fetch(`${base}/preview.html`)
    expect(await preview.text()).toContain('<title>preview</title>')
    const script = await fetch(`${base}/assets/index-abc.js`)
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(script.headers.get('cache-control')).toBe(IMMUTABLE_CACHE)
    expect((await fetch(`${base}/robots.txt`)).headers.get('content-type')).toBe('text/plain; charset=utf-8')
  })

  it('fichier manquant sous /assets/ : 404, jamais le HTML de l’application', async () => {
    const response = await fetch(`${base}/assets/index-old.js`)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('<title>')
  })

  it('seulement GET et HEAD', async () => {
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405)
    const head = await fetch(`${base}/`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(Number(head.headers.get('content-length'))).toBeGreaterThan(0)
  })
})

describe('refus du serveur de jetons côté navigateur', () => {
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

  it('débit dépassé : RATE_LIMITED avec le délai', async () => {
    const error = await tokenError(reply(429, { error: 'RATE_LIMITED', retryAfter: 42 }, { 'retry-after': '42' }))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.retryAfter).toBe(42)
    expect(error.localizedMessage('fr')).toContain('Trop de demandes')
  })

  it('démo injoignable (remise à zéro) : NETWORK_ERROR, réessayé par le catalogue', async () => {
    const error = await tokenError(reply(502, { error: 'UPSTREAM_ERROR' }))
    expect(error.code).toBe('NETWORK_ERROR')
    expect(error.status).toBe(502)
  })

  it('serveur non configuré ou origine refusée : le code du serveur', async () => {
    expect((await tokenError(reply(503, { error: 'NOT_CONFIGURED', missing: ['SURGE_SECRET_KEY'] }))).code).toBe('NOT_CONFIGURED')
    expect((await tokenError(reply(403, { error: 'ORIGIN_NOT_ALLOWED' }))).code).toBe('ORIGIN_NOT_ALLOWED')
    expect((await tokenError(new Response('oops', { status: 500 }))).code).toBe('UNKNOWN')
  })
})
