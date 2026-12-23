import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateWebhookSecret, signWebhook } from '../../../apps/core/server/lib/webhooks/signature'
import { verifyWebhook, WebhookVerificationError } from '../src/server'
import type { SurgeOpsEvent, SurgeWebhookEvent } from '../src/webhooks'

/**
 * `verifyWebhook` (.claude/architecture-webhooks.md § 12) contre la signature du serveur lui-même
 * (apps/core/server/lib/webhooks/signature.ts, testée avec les vecteurs de Standard Webhooks) : en-têtes, fenêtre de
 * temps, rotation, corps modifié, corps illisible, secret mal formé, refus dans un navigateur.
 */

afterEach(() => {
  vi.unstubAllGlobals()
})

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
const TIMESTAMP = Math.floor(NOW / 1000)
const BODY = JSON.stringify({
  type: 'media.processing.completed',
  timestamp: '2026-12-21T12:00:00.000Z',
  data: { projectId: 'p1', actor: { type: 'system' }, media: { id: 'm1' } },
})

function message(options: { secrets?: string[], body?: string, timestamp?: number } = {}) {
  const secrets = options.secrets ?? [generateWebhookSecret()]
  const timestamp = options.timestamp ?? TIMESTAMP
  const body = options.body ?? BODY
  const headers = new Headers({
    'webhook-id': 'evt_cm123',
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signWebhook('evt_cm123', timestamp, body, secrets),
  })
  return { secret: secrets[0]!, secrets, headers, body }
}

async function refusal(promise: Promise<unknown>): Promise<WebhookVerificationError> {
  const error = await promise.then(() => null, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(WebhookVerificationError)
  return error as WebhookVerificationError
}

describe('verifyWebhook', () => {
  it('message signé par le serveur : événement typé', async () => {
    const { secret, headers, body } = message()
    const event: SurgeWebhookEvent = await verifyWebhook({ body, headers, secret, now: NOW })
    expect(event.type).toBe('media.processing.completed')
    if (event.type === 'media.processing.completed') expect(event.data.media.id).toBe('m1')
  })

  it('webhook d\'exploitation : même vérification, événement typé à part', async () => {
    const body = JSON.stringify({ type: 'ops.alert.opened', timestamp: '2026-12-21T12:00:00.000Z', data: { alert: { id: 'a1', code: 'disk.low', openedAt: '2026-12-21T12:00:00.000Z', resolvedAt: null, details: { free: 1 } }, reminder: false, site: null, message: { en: 'Low disk space.', fr: 'Espace disque faible.' } } })
    const { secret, headers } = message({ body })
    const event = await verifyWebhook<SurgeOpsEvent>({ body, headers, secret, now: NOW })
    expect(event.type === 'ops.alert.opened' && event.data.alert.code).toBe('disk.low')
  })

  it('en-têtes en objet (Node, Express : casse quelconque, valeurs en tableau) et corps en octets', async () => {
    const { secret, headers, body } = message()
    const record = {
      'Webhook-Id': headers.get('webhook-id')!,
      'WEBHOOK-TIMESTAMP': [headers.get('webhook-timestamp')!],
      'webhook-signature': headers.get('webhook-signature')!,
      'content-type': undefined,
    }
    await expect(verifyWebhook({ body: new TextEncoder().encode(body), headers: record, secret, now: NOW })).resolves.toMatchObject({ type: 'media.processing.completed' })
    await expect(verifyWebhook({ body: new TextEncoder().encode(body).buffer, headers, secret, now: NOW })).resolves.toBeTruthy()
  })

  it('rotation : deux signatures, l\'ancien comme le nouveau secret suffit ; plusieurs secrets acceptés', async () => {
    const fresh = generateWebhookSecret()
    const old = generateWebhookSecret()
    const { headers, body } = message({ secrets: [fresh, old] })
    expect(headers.get('webhook-signature')!.split(' ')).toHaveLength(2)
    await expect(verifyWebhook({ body, headers, secret: fresh, now: NOW })).resolves.toBeTruthy()
    await expect(verifyWebhook({ body, headers, secret: old, now: NOW })).resolves.toBeTruthy()
    await expect(verifyWebhook({ body, headers, secret: [generateWebhookSecret(), old], now: NOW })).resolves.toBeTruthy()
  })

  it('secret sans préfixe whsec_ accepté (comme les bibliothèques du standard)', async () => {
    const { secret, headers, body } = message()
    await expect(verifyWebhook({ body, headers, secret: secret.slice('whsec_'.length), now: NOW })).resolves.toBeTruthy()
  })

  it('mauvais secret, corps relu puis resérialisé, ou signature d\'une autre version : refus `signature`', async () => {
    const { headers, body, secret } = message()
    expect((await refusal(verifyWebhook({ body, headers, secret: generateWebhookSecret(), now: NOW }))).code).toBe('signature')
    const reserialized = JSON.stringify(JSON.parse(body), null, 2)
    expect((await refusal(verifyWebhook({ body: reserialized, headers, secret, now: NOW }))).code).toBe('signature')
    const v2 = new Headers(headers)
    v2.set('webhook-signature', headers.get('webhook-signature')!.replace('v1,', 'v2,'))
    expect((await refusal(verifyWebhook({ body, headers: v2, secret, now: NOW }))).code).toBe('signature')
    const garbage = new Headers(headers)
    garbage.set('webhook-signature', 'v1,%%% v1,abc')
    expect((await refusal(verifyWebhook({ body, headers: garbage, secret, now: NOW }))).code).toBe('signature')
  })

  it('horodatage hors de la fenêtre (5 min par défaut, `tolerance` en secondes) : refus `timestamp`', async () => {
    const old = message({ timestamp: TIMESTAMP - 301 })
    expect((await refusal(verifyWebhook({ ...old, now: NOW }))).code).toBe('timestamp')
    const future = message({ timestamp: TIMESTAMP + 301 })
    expect((await refusal(verifyWebhook({ ...future, now: NOW }))).code).toBe('timestamp')
    await expect(verifyWebhook({ ...old, now: NOW, tolerance: 600 })).resolves.toBeTruthy()
    const edge = message({ timestamp: TIMESTAMP - 300 })
    await expect(verifyWebhook({ ...edge, now: NOW })).resolves.toBeTruthy()
    const { secret, body, headers } = message()
    headers.set('webhook-timestamp', 'demain')
    expect((await refusal(verifyWebhook({ body, headers, secret, now: NOW }))).code).toBe('timestamp')
  })

  it('en-tête absent : refus `missing-headers`', async () => {
    for (const name of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) {
      const { secret, body, headers } = message()
      headers.delete(name)
      expect((await refusal(verifyWebhook({ body, headers, secret, now: NOW }))).code, name).toBe('missing-headers')
    }
  })

  it('corps signé mais illisible : refus `payload`', async () => {
    for (const body of ['pas du JSON', '[]', '{"type":"media.created"}']) {
      const signed = message({ body })
      expect((await refusal(verifyWebhook({ ...signed, now: NOW }))).code, body).toBe('payload')
    }
  })

  it('secret absent ou mal formé : erreur de configuration (TypeError), pas un refus du message', async () => {
    const { headers, body } = message()
    await expect(verifyWebhook({ body, headers, secret: '', now: NOW })).rejects.toThrow(TypeError)
    await expect(verifyWebhook({ body, headers, secret: [], now: NOW })).rejects.toThrow(TypeError)
    await expect(verifyWebhook({ body, headers, secret: 'whsec_%%%', now: NOW })).rejects.toThrow(TypeError)
  })

  it('refuse de s\'exécuter dans un navigateur (le secret n\'y a pas sa place)', async () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('document', {})
    const { secret, headers, body } = message()
    await expect(verifyWebhook({ body, headers, secret, now: NOW })).rejects.toThrow(/never send a webhook secret to a browser/)
  })
})
