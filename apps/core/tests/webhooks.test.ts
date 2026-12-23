import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebhookDelivery, WebhookEndpoint } from '../server/generated/prisma/client'
import type { ApiMediaRecord } from '../server/lib/api/serializers'
import { openSecret, sealSecret, SecretBoxError } from '../server/lib/crypto/secret-box'
import { addressAllowed, allowedNetworks, checkWebhookUrl, ForbiddenAddressError, guardedLookup } from '../server/lib/webhooks/network'
import { toWebhookDeletedMedia, toWebhookMedia, webhookBody, webhookMessageId } from '../server/lib/webhooks/payload'
import {
  backlogExceeded,
  cancelQueuedDeliveries,
  claimDeliveries,
  type DeliveryLease,
  disableEndpoint,
  endpointVerdict,
  reapExpiredDeliveries,
  recordAttempt,
  retryDelivery,
  retryFailedDeliveries,
  type WebhookStore,
} from '../server/lib/webhooks/queue'
import { sendWebhook } from '../server/lib/webhooks/send'
import { switchValue } from '#shared/utils/switch'
import { resolveWebhookSettings } from '../server/lib/webhooks/settings'
import { generateWebhookSecret, signWebhook, webhookSignature, webhookSignatureMatches } from '../server/lib/webhooks/signature'
import { createWebhookSchema, updateWebhookSchema } from '../shared/schemas/webhooks'
import { WEBHOOK_EVENT_SCHEMAS, webhookEventSchema } from '../shared/schemas/webhook-events'
import {
  formatWebhookEvents,
  normalizeChanges,
  parseRetryAfter,
  parseWebhookEvents,
  WEBHOOK_FAILING_WINDOW_MS,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_AFTER_MAX_MS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_RETRY_DELAYS_MS,
  webhookFailing,
  webhookRetryDelay,
  webhookSubscribes,
} from '../shared/utils/webhooks'

/**
 * Webhooks (.claude/architecture-webhooks.md, WH-1) : règles partagées, signature Standard Webhooks, secret chiffré,
 * garde réseau (SSRF), envoi contre un serveur local, file des livraisons sur un magasin en mémoire, corps des messages.
 */

// ─── Règles partagées ─────────────────────────────────────────────────────────

describe('abonnements', () => {
  it('lit et écrit les listes dans l’ordre du catalogue, « * » gardé', () => {
    expect(formatWebhookEvents(['media.trashed', 'media.created', 'media.created', 'inconnu'])).toBe('media.created media.trashed')
    expect(formatWebhookEvents('*')).toBe('*')
    expect(formatWebhookEvents(['media.created', '*'])).toBe('*')
    expect(parseWebhookEvents('media.trashed  media.created inconnu')).toEqual(['media.created', 'media.trashed'])
    expect(parseWebhookEvents('*')).toBe('*')
  })

  it('« * » couvre tous les types sauf l’envoi de test', () => {
    expect(webhookSubscribes('*', 'media.processing.failed')).toBe(true)
    expect(webhookSubscribes('*', 'webhook.test')).toBe(false)
    expect(webhookSubscribes('media.created', 'media.updated')).toBe(false)
    expect(webhookSubscribes('media.created media.updated', 'media.updated')).toBe(true)
  })

  it('normalise les champs changés', () => {
    expect(normalizeChanges(['tags', 'file', 'tags', 'nope'])).toEqual(['file', 'tags'])
  })

  it('valide la saisie d’une destination', () => {
    expect(createWebhookSchema.safeParse({ url: 'https://a.example', events: [] }).success).toBe(false)
    expect(createWebhookSchema.safeParse({ url: 'https://a.example', events: ['media.oops'] }).success).toBe(false)
    expect(createWebhookSchema.safeParse({ url: 'https://a.example', events: ['webhook.test'] }).success).toBe(false)
    expect(createWebhookSchema.parse({ url: ' https://a.example ', events: '*', description: '  ' })).toEqual({ url: 'https://a.example', events: '*', description: null })
    expect(updateWebhookSchema.parse({ enabled: false })).toEqual({ enabled: false })
  })
})

describe('calendrier des essais', () => {
  it('suit le calendrier, avec ± 10 % d’aléa, puis s’arrête après 10 essais', () => {
    expect(webhookRetryDelay(1, null, 0.5)).toBe(WEBHOOK_RETRY_DELAYS_MS[1])
    expect(webhookRetryDelay(2, null, 0)).toBe(Math.round(300_000 * 0.9))
    expect(webhookRetryDelay(2, null, 0.999_999)).toBeLessThanOrEqual(330_000)
    expect(webhookRetryDelay(WEBHOOK_MAX_ATTEMPTS - 1, null, 0.5)).toBe(86_400_000)
    expect(webhookRetryDelay(WEBHOOK_MAX_ATTEMPTS, null, 0.5)).toBeNull()
    // ~3 jours au total.
    const total = WEBHOOK_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0)
    expect(total / 3_600_000).toBeGreaterThan(70)
    expect(total / 3_600_000).toBeLessThan(80)
  })

  it('honore Retry-After, plafonné à 1 h, jamais plus court que le calendrier', () => {
    expect(webhookRetryDelay(1, 60_000, 0.5)).toBe(60_000)
    expect(webhookRetryDelay(1, 10 * 3_600_000, 0.5)).toBe(WEBHOOK_RETRY_AFTER_MAX_MS)
    expect(webhookRetryDelay(5, 1_000, 0.5)).toBe(WEBHOOK_RETRY_DELAYS_MS[5])
  })

  it('lit Retry-After en secondes ou en date HTTP', () => {
    const now = Date.parse('2026-12-20T10:00:00Z')
    expect(parseRetryAfter('120', now)).toBe(120_000)
    expect(parseRetryAfter('Sun, 20 Dec 2026 10:01:00 GMT', now)).toBe(60_000)
    expect(parseRetryAfter('demain', now)).toBeNull()
    expect(parseRetryAfter(undefined, now)).toBeNull()
  })

  it('désactive après 3 jours sans réussite et 10 échecs d’affilée', () => {
    const now = Date.parse('2026-12-20T10:00:00Z')
    const old = new Date(now - WEBHOOK_FAILING_WINDOW_MS)
    expect(webhookFailing({ failureStreak: 10, lastSuccessAt: old, createdAt: old }, now)).toBe(true)
    expect(webhookFailing({ failureStreak: 9, lastSuccessAt: old, createdAt: old }, now)).toBe(false)
    expect(webhookFailing({ failureStreak: 50, lastSuccessAt: new Date(now - 3_600_000), createdAt: old }, now)).toBe(false)
    expect(webhookFailing({ failureStreak: 10, lastSuccessAt: null, createdAt: old }, now)).toBe(true)
  })
})

describe('réglages', () => {
  it('lit on / off et coupe tout en démo', () => {
    expect(switchValue('off', true)).toBe(false)
    expect(switchValue(false, true)).toBe(false)
    expect(switchValue('', false)).toBe(false)
    expect(switchValue('nimporte', true)).toBe(true)
    expect(resolveWebhookSettings({}, false)).toMatchObject({ enabled: true, dispatch: true, allowed: null, retentionDays: 30, disabledBy: null })
    expect(resolveWebhookSettings({ enabled: 'off' }, false)).toMatchObject({ enabled: false, disabledBy: 'setting' })
    expect(resolveWebhookSettings({ enabled: 'on' }, true)).toMatchObject({ enabled: false, disabledBy: 'demo' })
    expect(resolveWebhookSettings({ retentionDays: '7', dispatch: 'off' }, false)).toMatchObject({ retentionDays: 7, dispatch: false })
    expect(resolveWebhookSettings({ retentionDays: '0' }, false).retentionDays).toBe(30)
  })
})

// ─── Signature et secret ──────────────────────────────────────────────────────

describe('signature Standard Webhooks', () => {
  // Vecteur des bibliothèques de référence du standard.
  const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw' // gitleaks:allow (vecteur public de la spécification)
  const id = 'msg_p5jXN8AQM9LWM0D4loKWxJek'
  const timestamp = 1614265330
  const body = '{"test": 2432232314}'

  it('produit la signature du vecteur de référence', () => {
    expect(webhookSignature(id, timestamp, body, secret)).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=')
  })

  it('porte deux signatures pendant une rotation, la nouvelle d’abord', () => {
    const fresh = generateWebhookSecret()
    expect(fresh).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    const header = signWebhook(id, timestamp, body, [fresh, secret])
    expect(header.split(' ')).toHaveLength(2)
    expect(header.startsWith(webhookSignature(id, timestamp, body, fresh))).toBe(true)
    expect(webhookSignatureMatches(id, timestamp, body, header, secret)).toBe(true)
    expect(webhookSignatureMatches(id, timestamp, body, header, fresh)).toBe(true)
    expect(webhookSignatureMatches(id, timestamp, `${body} `, header, secret)).toBe(false)
    expect(webhookSignatureMatches(id, timestamp + 1, body, header, secret)).toBe(false)
  })

  it('chiffre le secret avec un contexte propre et l’identifiant de la destination', () => {
    const key = 'k'.repeat(40)
    const sealed = sealSecret(Buffer.from(secret), 'ep1', key, 'surge-media/webhooks/v1')
    expect(sealed).not.toContain(secret)
    expect(openSecret(sealed, 'ep1', key, 'surge-media/webhooks/v1').toString()).toBe(secret)
    expect(() => openSecret(sealed, 'ep2', key, 'surge-media/webhooks/v1')).toThrow(SecretBoxError)
    expect(() => openSecret(sealed, 'ep1', key, 'surge-media/mfa/v1')).toThrow(SecretBoxError)
    expect(() => sealSecret(Buffer.from(secret), 'ep1', undefined, 'surge-media/webhooks/v1')).toThrow(SecretBoxError)
  })
})

// ─── Garde réseau ─────────────────────────────────────────────────────────────

describe('garde réseau (SSRF)', () => {
  const closed = { allowed: null }

  it.each([
    'https://127.0.0.1/hook',
    'https://[::1]/hook',
    'https://10.1.2.3/hook',
    'https://172.16.0.1/hook',
    'https://192.168.1.10/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[fd00::1]/hook',
    'https://0.0.0.0/hook',
    'https://2130706433/hook',
    'https://0x7f000001/hook',
    'https://017700000001/hook',
  ])('refuse %s', (url) => {
    expect(checkWebhookUrl(url, closed)).toEqual({ ok: false, code: 'WEBHOOK_URL_FORBIDDEN' })
  })

  it('accepte une adresse publique en https, refuse le reste de la forme', () => {
    expect(checkWebhookUrl('https://hooks.example.com/surge?x=1', closed)).toEqual({ ok: true, url: 'https://hooks.example.com/surge?x=1' })
    expect(checkWebhookUrl('https://93.184.215.14/hook', closed).ok).toBe(true)
    expect(checkWebhookUrl('http://hooks.example.com/', closed)).toEqual({ ok: false, code: 'WEBHOOK_URL_INSECURE' })
    expect(checkWebhookUrl('https://user:pass@hooks.example.com/', closed).ok).toBe(false)
    expect(checkWebhookUrl('https://hooks.example.com/#x', closed).ok).toBe(false)
    expect(checkWebhookUrl('ftp://hooks.example.com/', closed).ok).toBe(false)
    expect(checkWebhookUrl(`https://hooks.example.com/${'a'.repeat(200)}`, closed)).toEqual({ ok: false, code: 'WEBHOOK_URL_INVALID' })
    expect(checkWebhookUrl('pas une url', closed)).toEqual({ ok: false, code: 'WEBHOOK_URL_INVALID' })
  })

  it('ouvre les réseaux choisis par l’exploitant, http compris', () => {
    const open = { allowed: allowedNetworks('loopback,10.0.0.0/8') }
    expect(allowedNetworks('')).toBeNull()
    expect(checkWebhookUrl('http://127.0.0.1:8080/hook', open).ok).toBe(true)
    expect(checkWebhookUrl('http://10.2.3.4/hook', open).ok).toBe(true)
    expect(checkWebhookUrl('https://192.168.1.10/hook', open).ok).toBe(false)
    expect(checkWebhookUrl('http://93.184.215.14/hook', open)).toEqual({ ok: false, code: 'WEBHOOK_URL_INSECURE' })
    // Un nom en http n'est accepté qu'une fois un réseau ouvert ; ses adresses sont contrôlées à la connexion.
    expect(checkWebhookUrl('http://intranet.local/hook', open).ok).toBe(true)
    expect(addressAllowed('8.8.8.8', open, true)).toBe(false)
    expect(addressAllowed('8.8.8.8', open, false)).toBe(true)
  })

  it('juge les IPv4 cachées dans une adresse IPv6', () => {
    expect(addressAllowed('::ffff:7f00:1', closed, false)).toBe(false)
    expect(addressAllowed('::ffff:8.8.8.8', closed, false)).toBe(true)
    expect(addressAllowed('64:ff9b::a9fe:a9fe', closed, false)).toBe(false)
    expect(addressAllowed('2002:7f00:1::', closed, false)).toBe(false)
    expect(addressAllowed('2606:4700::1111', closed, false)).toBe(true)
    expect(addressAllowed('pas une ip', closed, false)).toBe(false)
  })

  function lookup(policy: { allowed: ReturnType<typeof allowedNetworks> }, insecure: boolean, addresses: { address: string, family: number }[], options: { all?: boolean, family?: number } = { all: true }) {
    const fn = guardedLookup(policy, insecure, (_host, cb) => cb(null, addresses))
    return new Promise<{ error: unknown, result: unknown }>(resolve => fn('hooks.example.com', options, (error, result) => resolve({ error, result })))
  }

  it('contrôle chaque adresse résolue (rebinding, réponses mêlées)', async () => {
    const ok = await lookup(closed, false, [{ address: '93.184.215.14', family: 4 }])
    expect(ok.error).toBeNull()
    expect(ok.result).toEqual([{ address: '93.184.215.14', family: 4 }])
    const mixed = await lookup(closed, false, [{ address: '93.184.215.14', family: 4 }, { address: '10.0.0.5', family: 4 }])
    expect(mixed.error).toBeInstanceOf(ForbiddenAddressError)
    const mapped = await lookup(closed, false, [{ address: '::ffff:169.254.169.254', family: 6 }])
    expect(mapped.error).toBeInstanceOf(ForbiddenAddressError)
    const single = await lookup(closed, false, [{ address: '2606:2800:220:1::1', family: 6 }], { family: 6 })
    expect(single.result).toBe('2606:2800:220:1::1')
  })
})

// ─── Envoi ────────────────────────────────────────────────────────────────────

describe('envoi', () => {
  let server: Server
  let base: string
  const seen: { headers: Record<string, string | string[] | undefined>, body: string }[] = []
  let respond: (res: import('node:http').ServerResponse) => void = res => res.end()
  const policy = { allowed: allowedNetworks('loopback') }

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk: Buffer) => (body += chunk.toString()))
      req.on('end', () => {
        seen.push({ headers: req.headers, body })
        respond(res)
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  beforeEach(() => {
    seen.length = 0
  })

  const send = (path = '/hook', timeoutMs?: number) => sendWebhook({ url: `${base}${path}`, body: '{"a":1}', headers: { 'webhook-id': 'evt_1' }, policy, timeoutMs })

  it('2xx : réussite, en-têtes et corps transmis, réponse résumée', async () => {
    respond = (res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('merci\u0000\nbien reçu')
    }
    const result = await send()
    expect(result).toMatchObject({ ok: true, status: 200, error: null })
    expect(result.response).not.toContain('\u0000')
    expect(seen[0]!.body).toBe('{"a":1}')
    expect(seen[0]!.headers['webhook-id']).toBe('evt_1')
    expect(seen[0]!.headers['content-type']).toContain('application/json')
    expect(seen[0]!.headers['user-agent']).toBe('SurgeMedia-Webhooks')
  })

  it('3xx : échec, jamais suivi', async () => {
    respond = (res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/' })
      res.end()
    }
    expect(await send()).toMatchObject({ ok: false, status: 302, error: 'redirect' })
    expect(seen).toHaveLength(1)
  })

  it('410 et 503 avec Retry-After', async () => {
    respond = (res) => {
      res.writeHead(410)
      res.end()
    }
    expect(await send()).toMatchObject({ ok: false, status: 410, error: 'http_status', retryAfterMs: null })
    respond = (res) => {
      res.writeHead(503, { 'retry-after': '30' })
      res.end()
    }
    expect(await send()).toMatchObject({ ok: false, status: 503, retryAfterMs: 30_000 })
  })

  it('délai dépassé', async () => {
    respond = () => {}
    expect(await send('/lent', 200)).toMatchObject({ ok: false, status: null, error: 'timeout' })
  })

  it('refuse le loopback quand l’exploitant ne l’a pas ouvert', async () => {
    const result = await sendWebhook({ url: `${base}/hook`, body: '{}', headers: {}, policy: { allowed: null } })
    expect(result).toMatchObject({ ok: false, error: 'forbidden_address' })
    expect(seen).toHaveLength(0)
  })
})

// ─── File des livraisons (magasin en mémoire) ─────────────────────────────────

type Row = Record<string, unknown>

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key]
    if (condition === null || typeof condition !== 'object' || condition instanceof Date) {
      return condition instanceof Date ? (value as Date)?.getTime() === condition.getTime() : value === condition
    }
    const ops = condition as Record<string, unknown>
    return Object.entries(ops).every(([op, operand]) => {
      switch (op) {
        case 'in': return (operand as unknown[]).includes(value)
        case 'notIn': return !(operand as unknown[]).includes(value)
        case 'lte': return value !== null && (value as Date) <= (operand as Date)
        case 'lt': return value !== null && (value as Date) < (operand as Date)
        case 'gte': return value !== null && (value as Date) >= (operand as Date)
        default: throw new Error(`Opérateur non géré : ${op}`)
      }
    })
  })
}

function apply(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && !(value instanceof Date) && 'increment' in value) row[key] = (row[key] as number) + (value as { increment: number }).increment
    else row[key] = value
  }
}

function memoryStore() {
  const deliveries: WebhookDelivery[] = []
  const endpoints: WebhookEndpoint[] = []
  const store: WebhookStore = {
    webhookDelivery: {
      findMany: async ({ where, orderBy, take }) => {
        let rows = deliveries.filter(row => matches(row as unknown as Row, where as Row))
        if (orderBy) rows = [...rows].sort((a, b) => a.runAfter.getTime() - b.runAfter.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
        return rows.slice(0, take ?? rows.length).map(row => ({ ...row }))
      },
      updateMany: async ({ where, data }) => {
        const rows = deliveries.filter(row => matches(row as unknown as Row, where as Row))
        for (const row of rows) apply(row as unknown as Row, data as Row)
        return { count: rows.length }
      },
      count: async ({ where }) => deliveries.filter(row => matches(row as unknown as Row, where as Row)).length,
    },
    webhookEndpoint: {
      findMany: async ({ where }) => endpoints.filter(row => matches(row as unknown as Row, where as Row)).map(row => ({ ...row })),
      updateMany: async ({ where, data }) => {
        const rows = endpoints.filter(row => matches(row as unknown as Row, where as Row))
        for (const row of rows) apply(row as unknown as Row, data as Row)
        return { count: rows.length }
      },
    },
  }
  return { store, deliveries, endpoints }
}

const T0 = new Date('2026-12-20T10:00:00Z')

function endpointRow(id: string, overrides: Partial<WebhookEndpoint> = {}): WebhookEndpoint {
  return {
    id, projectId: 'p1', url: `https://hooks.example.com/${id}`, description: null, events: '*', secret: 'sealed', previousSecret: null,
    previousSecretExpiresAt: null, enabled: true, disabledReason: null, disabledAt: null, lastSuccessAt: null, lastFailureAt: null,
    failureStreak: 0, createdById: null, createdAt: new Date(T0.getTime() - 10 * 86_400_000), updatedAt: T0, ...overrides,
  }
}

let sequence = 0
function deliveryRow(endpointId: string, overrides: Partial<WebhookDelivery> = {}): WebhookDelivery {
  sequence++
  return {
    id: `d${sequence}`, eventId: `e${sequence}`, endpointId, status: 'QUEUED', attempts: 0, runAfter: new Date(T0.getTime() - 1000 + sequence),
    lockedBy: null, leaseUntil: null, lastStatus: null, lastDurationMs: null, lastError: null, lastResponse: null,
    createdAt: new Date(T0.getTime() - 1000 + sequence), updatedAt: T0, finishedAt: null, ...overrides,
  }
}

const failure = (status: number | null, retryAfterMs: number | null = null) => ({ ok: false, status, durationMs: 12, error: status ? 'http_status' as const : 'connection' as const, response: null, retryAfterMs })
const success = { ok: true, status: 204, durationMs: 8, error: null, response: null, retryAfterMs: null }

describe('file des livraisons', () => {
  it('prend les livraisons prêtes, 4 au plus par destination, sans double prise', async () => {
    const { store, deliveries } = memoryStore()
    for (let i = 0; i < 6; i++) deliveries.push(deliveryRow('a'))
    deliveries.push(deliveryRow('b'), deliveryRow('b', { runAfter: new Date(T0.getTime() + 60_000) }))
    const first = await claimDeliveries(store, 'w1', T0, 16, 4)
    expect(first.filter(lease => lease.endpointId === 'a')).toHaveLength(4)
    expect(first.filter(lease => lease.endpointId === 'b')).toHaveLength(1)
    // Un autre processus ne reprend pas ce qui est déjà pris ; la limite par destination est propre à chacun.
    const second = await claimDeliveries(store, 'w2', T0, 16, 4)
    expect(second.map(lease => lease.endpointId)).toEqual(['a', 'a'])
    expect(new Set([...first, ...second].map(lease => lease.id)).size).toBe(7)
    // Envois déjà en cours dans ce processus.
    deliveries.push(deliveryRow('c'), deliveryRow('c'))
    expect(await claimDeliveries(store, 'w1', T0, 16, 4, new Map([['c', 3]]))).toHaveLength(1)
    expect(await claimDeliveries(store, 'w1', T0, 0, 4)).toEqual([])
  })

  it('une destination lente, la plus ancienne et la plus fournie, ne retient pas les autres', async () => {
    const { store, deliveries } = memoryStore()
    for (let i = 0; i < 200; i++) deliveries.push(deliveryRow('lente'))
    for (let i = 0; i < 5; i++) deliveries.push(deliveryRow('b'))
    deliveries.push(deliveryRow('c'))
    const count = (leases: DeliveryLease[], id: string) => leases.filter(lease => lease.endpointId === id).length
    const first = await claimDeliveries(store, 'w1', T0, 16, 4)
    expect([count(first, 'lente'), count(first, 'b'), count(first, 'c')]).toEqual([4, 4, 1])
    // Ses 4 envois durent encore : les places libres vont aux autres.
    const second = await claimDeliveries(store, 'w1', T0, 12, 4, new Map([['lente', 4]]))
    expect(second.map(lease => lease.endpointId)).toEqual(['b'])
    expect(await claimDeliveries(store, 'w1', T0, 12, 4, new Map([['lente', 4]]))).toEqual([])
  })

  async function claimOne(store: WebhookStore): Promise<DeliveryLease> {
    const [lease] = await claimDeliveries(store, 'w1', T0, 1, 4)
    return lease!
  }

  it('réussite : livraison terminée, destination remise à zéro', async () => {
    const { store, deliveries, endpoints } = memoryStore()
    endpoints.push(endpointRow('a', { failureStreak: 4 }))
    deliveries.push(deliveryRow('a'))
    const outcome = await recordAttempt(store, await claimOne(store), success, T0, 0.5)
    expect(outcome).toEqual({ kind: 'succeeded' })
    expect(deliveries[0]).toMatchObject({ status: 'SUCCEEDED', attempts: 1, lockedBy: null, lastStatus: 204, finishedAt: T0 })
    expect(endpoints[0]).toMatchObject({ failureStreak: 0, lastSuccessAt: T0 })
  })

  it('échec : nouvel essai selon le calendrier, puis échec définitif au 10ᵉ', async () => {
    const { store, deliveries, endpoints } = memoryStore()
    endpoints.push(endpointRow('a'))
    deliveries.push(deliveryRow('a'))
    const outcome = await recordAttempt(store, await claimOne(store), failure(500), T0, 0.5)
    expect(outcome).toEqual({ kind: 'retry', runAfter: new Date(T0.getTime() + 5_000) })
    expect(deliveries[0]).toMatchObject({ status: 'QUEUED', attempts: 1, lockedBy: null, lastStatus: 500 })
    expect(endpoints[0]).toMatchObject({ failureStreak: 1, lastFailureAt: T0 })

    deliveries[0]!.attempts = WEBHOOK_MAX_ATTEMPTS - 1
    deliveries[0]!.runAfter = T0
    expect(await recordAttempt(store, await claimOne(store), failure(null), T0, 0.5)).toEqual({ kind: 'failed' })
    expect(deliveries[0]).toMatchObject({ status: 'FAILED', attempts: WEBHOOK_MAX_ATTEMPTS, finishedAt: T0 })
  })

  it('410 : aucun nouvel essai, destination désactivée (gone)', async () => {
    const { store, deliveries, endpoints } = memoryStore()
    endpoints.push(endpointRow('a'))
    deliveries.push(deliveryRow('a'), deliveryRow('a'), deliveryRow('a'))
    const lease = await claimOne(store)
    const record = failure(410)
    expect(await recordAttempt(store, lease, record, T0, 0.5)).toEqual({ kind: 'failed' })
    const reason = await endpointVerdict(store, 'a', record, T0)
    expect(reason).toBe('gone')
    expect(await disableEndpoint(store, 'a', reason!, T0)).toBe(true)
    expect(endpoints[0]).toMatchObject({ enabled: false, disabledReason: 'gone', disabledAt: T0 })
    expect(deliveries.slice(1).map(row => row.status)).toEqual(['CANCELLED', 'CANCELLED'])
    // Déjà désactivée : rien à refaire ni à journaliser.
    expect(await disableEndpoint(store, 'a', 'failing', T0)).toBe(false)
  })

  it('échecs ininterrompus : désactivation (failing) seulement passé la fenêtre', async () => {
    const { store, endpoints } = memoryStore()
    endpoints.push(endpointRow('a', { failureStreak: 10 }), endpointRow('b', { failureStreak: 10, lastSuccessAt: new Date(T0.getTime() - 3_600_000) }))
    expect(await endpointVerdict(store, 'a', failure(500), T0)).toBe('failing')
    expect(await endpointVerdict(store, 'b', failure(500), T0)).toBeNull()
    expect(await endpointVerdict(store, 'a', success, T0)).toBeNull()
  })

  it('bail perdu : l’essai n’écrit rien', async () => {
    const { store, deliveries, endpoints } = memoryStore()
    endpoints.push(endpointRow('a'))
    deliveries.push(deliveryRow('a'))
    const lease = await claimOne(store)
    deliveries[0]!.lockedBy = 'w2'
    expect(await recordAttempt(store, lease, success, T0, 0.5)).toEqual({ kind: 'lost' })
    expect(endpoints[0]!.lastSuccessAt).toBeNull()
  })

  it('baux échus remis en file sans compter d’essai', async () => {
    const { store, deliveries } = memoryStore()
    deliveries.push(deliveryRow('a', { status: 'RUNNING', lockedBy: 'mort', leaseUntil: new Date(T0.getTime() - 1) }), deliveryRow('a', { status: 'RUNNING', lockedBy: 'vivant', leaseUntil: new Date(T0.getTime() + 30_000) }))
    expect(await reapExpiredDeliveries(store, T0)).toBe(1)
    expect(deliveries.map(row => row.status)).toEqual(['QUEUED', 'RUNNING'])
    expect(deliveries[0]).toMatchObject({ attempts: 0, lockedBy: null, runAfter: T0 })
  })

  it('renvois manuels et plafond de livraisons en attente', async () => {
    const { store, deliveries } = memoryStore()
    const old = new Date(T0.getTime() - 8 * 86_400_000)
    deliveries.push(
      deliveryRow('a', { status: 'FAILED', attempts: 10 }),
      deliveryRow('a', { status: 'QUEUED' }),
      deliveryRow('a', { status: 'CANCELLED' }),
      deliveryRow('a', { status: 'FAILED', createdAt: old }),
    )
    expect(await retryDelivery(store, deliveries[0]!.id, T0)).toBe(true)
    expect(deliveries[0]).toMatchObject({ status: 'QUEUED', attempts: 0, runAfter: T0 })
    expect(await retryDelivery(store, deliveries[1]!.id, T0)).toBe(false)
    expect(await retryFailedDeliveries(store, 'a', new Date(T0.getTime() - 7 * 86_400_000), T0)).toBe(1)
    expect(deliveries[3]!.status).toBe('FAILED')
    expect(await cancelQueuedDeliveries(store, 'a', T0)).toBe(3)
    expect(await backlogExceeded(store, 'a')).toBe(false)
  })
})

// ─── Corps des messages ───────────────────────────────────────────────────────

describe('corps des messages', () => {
  beforeEach(() => {
    vi.stubGlobal('useRuntimeConfig', () => ({ media: { signingSecret: 'secret-de-test', previousSigningSecret: '' }, session: {} }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function image(overrides: Partial<ApiMediaRecord> = {}): ApiMediaRecord {
    return {
      id: 'cmimage0001', projectId: 'p1', folderId: null, kind: 'IMAGE', visibility: 'PUBLIC', storageKey: 'originals/2026/12/x.jpg',
      version: 2, originalName: 'Plage.jpg', mimeType: 'image/jpeg', size: 1000, checksum: 'a'.repeat(64), width: 800, height: 600,
      duration: null, title: 'Plage', altText: null, searchTitle: null, searchName: '', searchAlt: null, metadata: null, focalX: null, focalY: null,
      posterKey: null, posterWidth: null, posterHeight: null, posterSize: null, posterTime: null, processingState: null,
      placeholder: null, placeholderColor: null, placeholderVersion: null,
      uploadedById: null, uploadedByTokenId: null, uploadSubject: null, duplicatedFromId: null, sourceRef: 'legacy/42',
      createdAt: new Date('2026-12-20T10:00:00Z'), updatedAt: new Date('2026-12-20T11:00:00Z'), deletedAt: null,
      textTracks: [], renditions: [], streams: [], jobs: [], tags: [],
      ...overrides,
    } as unknown as ApiMediaRecord
  }

  it('média public : objet de l’API v1 vu par une clé secrète, sans signature', () => {
    const media = toWebhookMedia(image(), 'https://media.example.com')
    expect(media.url).toMatch(/^https:\/\/media\.example\.com\/m\//)
    expect(media.url).not.toContain('sig=')
    expect(media.sourceRef).toBe('legacy/42')
    expect(media.urlExpiresAt).toBeNull()
  })

  it('média privé : aucune URL, rien de signé', () => {
    const media = toWebhookMedia(image({ visibility: 'PRIVATE' }), 'https://media.example.com')
    expect(media).toMatchObject({ visibility: 'private', url: null, sources: [], streaming: null, previewUrl: null, urlTemplate: null, urlExpiresAt: null })
    expect(JSON.stringify(media)).not.toContain('sig=')
  })

  it('corps et identifiant de message', () => {
    const at = new Date('2026-12-20T12:00:00Z')
    const gone = toWebhookDeletedMedia({ id: 'm1', kind: 'VIDEO', version: 3, sourceRef: null }, at)
    const body = webhookBody('media.deleted', at, { projectId: 'p1', actor: { type: 'system' }, reason: 'purged', media: gone })
    expect(Object.keys(JSON.parse(body))).toEqual(['type', 'timestamp', 'data'])
    expect(JSON.parse(body)).toEqual({
      type: 'media.deleted',
      timestamp: '2026-12-20T12:00:00.000Z',
      data: { projectId: 'p1', actor: { type: 'system' }, reason: 'purged', media: { id: 'm1', kind: 'video', version: 3, sourceRef: null, deletedAt: '2026-12-20T12:00:00.000Z' } },
    })
    expect(webhookMessageId('abc')).toBe('evt_abc')
  })

  it('contrat : chaque corps produit respecte le schéma de son type (section webhooks de l’OpenAPI)', () => {
    expect(Object.keys(WEBHOOK_EVENT_SCHEMAS)).toEqual([...WEBHOOK_EVENT_TYPES])
    const at = new Date('2026-12-20T12:00:00Z')
    const base = 'https://media.example.com'
    const actor = { type: 'credential', id: 'key1', subject: 'user-42' } as const
    const publicMedia = toWebhookMedia(image(), base)
    const privateMedia = toWebhookMedia(image({ visibility: 'PRIVATE' }), base)
    const bodies = [
      webhookBody('media.created', at, { projectId: 'p1', actor, origin: 'upload', media: publicMedia }),
      webhookBody('media.updated', at, { projectId: 'p1', actor: { type: 'user', id: 'u1' }, changes: ['visibility', 'tags'], media: privateMedia }),
      webhookBody('media.trashed', at, { projectId: 'p1', actor, media: publicMedia }),
      webhookBody('media.restored', at, { projectId: 'p1', actor, media: privateMedia }),
      webhookBody('media.deleted', at, { projectId: 'p1', actor, reason: 'moved', media: toWebhookDeletedMedia({ id: 'm1', kind: 'IMAGE', version: 2, sourceRef: 'legacy/42' }, at) }),
      webhookBody('media.processing.completed', at, { projectId: 'p1', actor: { type: 'system' }, media: publicMedia }),
      webhookBody('media.processing.failed', at, { projectId: 'p1', actor: { type: 'system' }, error: { code: 'TOO_LONG', detail: null }, media: publicMedia }),
      webhookBody('webhook.test', at, { projectId: 'p1', endpointId: 'e1', actor: { type: 'user', id: 'u1' } }),
    ]
    for (const body of bodies) {
      const parsed = JSON.parse(body) as { type: keyof typeof WEBHOOK_EVENT_SCHEMAS }
      const result = WEBHOOK_EVENT_SCHEMAS[parsed.type].strict().safeParse(parsed)
      expect(result.success, `${parsed.type} : ${result.error?.message}`).toBe(true)
      expect(webhookEventSchema.safeParse(parsed).success).toBe(true)
    }
    // Un champ manquant est vu : le schéma n'accepte pas n'importe quoi.
    expect(webhookEventSchema.safeParse({ type: 'media.created', timestamp: at.toISOString(), data: { projectId: 'p1', actor } }).success).toBe(false)
  })
})
