import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { Readable } from 'node:stream'
import { Disk } from 'flydrive'
import { FSDriver } from 'flydrive/drivers/fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { imageHandler } from '../server/lib/media/handlers/image'
import { planTransform } from '../server/lib/media/transform-plan'
import { createFlydriveStorage } from '../server/lib/storage/flydrive'
import { StorageFileMissing, type MediaStorage } from '../server/lib/storage/types'
import { parseTransformation } from '../shared/utils/transforms'

/**
 * Fichier que la base connaît mais que le stockage n'a plus, ou plus en entier : jamais de client bloqué, d'erreur
 * mise en cache ni de place perdue dans la file des traitements (constaté le 2026-12-22 sur la 0.3.0).
 */

const mocks = vi.hoisted(() => ({
  media: null as unknown,
  storage: null as unknown,
  begin: vi.fn(),
  sent: vi.fn(),
}))
vi.mock('../server/lib/media/cache', () => ({
  findDeliveryMedia: async () => mocks.media,
  reloadDeliveryMedia: async () => mocks.media,
  variantCache: new Map(),
}))
vi.mock('../server/lib/storage', async () => ({
  useMediaStorage: async () => mocks.storage,
  StorageFileMissing: (await import('../server/lib/storage/types')).StorageFileMissing,
}))
vi.mock('../server/lib/analytics/service', () => ({
  recordDeliveryFailure: vi.fn(),
  recordGeneration: vi.fn(),
  recordOldVersion: vi.fn(),
  trackDelivery: () => ({ notModified: vi.fn(), begin: mocks.begin, sent: mocks.sent }),
}))

let root: string
let storage: MediaStorage
const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'surge-media-missing-'))
  await mkdir(join(root, 'originals'))
  await writeFile(join(root, 'originals/ok.mp4'), 'x'.repeat(1000))
  await writeFile(join(root, 'originals/short.mp4'), 'x'.repeat(400))
  const readRange = async (key: string, { start, end }: { start: number, end: number }) => (await import('node:fs')).createReadStream(join(root, key), { start, end })
  storage = createFlydriveStorage('local', new Disk(new FSDriver({ location: root, visibility: 'private' })), '', readRange, root)
  mocks.storage = storage
})
afterAll(async () => {
  errors.mockRestore()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('stockage : flux d\'un fichier absent', () => {
  it('rejette la promesse, en entier ou par plage, au lieu d\'un événement `error` ultérieur', async () => {
    await expect(storage.getStream('originals/none.mp4')).rejects.toBeInstanceOf(StorageFileMissing)
    await expect(storage.getStream('originals/none.mp4', { start: 0, end: 9 })).rejects.toMatchObject({ key: 'originals/none.mp4' })
    expect((await buffer(await storage.getStream('originals/ok.mp4'))).length).toBe(1000)
    expect((await buffer(await storage.getStream('originals/ok.mp4', { start: 10, end: 19 }))).length).toBe(10)
  })

  it('S3 : NoSuchKey direct (plage) ou enveloppé par Flydrive ; une autre erreur reste elle-même', async () => {
    const failing = (error: unknown) => createFlydriveStorage('s3', { getStream: () => Promise.reject(error) } as unknown as Disk, 'p/', () => Promise.reject(error))
    const noKey = Object.assign(new Error('no key'), { name: 'NoSuchKey' })
    await expect(failing(noKey).getStream('a', { start: 0, end: 1 })).rejects.toBeInstanceOf(StorageFileMissing)
    await expect(failing(new Error('read', { cause: noKey })).getStream('a')).rejects.toBeInstanceOf(StorageFileMissing)
    const denied = Object.assign(new Error('denied'), { name: 'AccessDenied' })
    await expect(failing(denied).getStream('a')).rejects.toBe(denied)
  })
})

it('transformation : une lecture interrompue échoue au lieu d\'attendre sans fin', async () => {
  const parsed = parseTransformation('w_10')
  const planned = parsed.ok && planTransform(parsed.transformation, { width: 40, height: 20, hasAlpha: false, focal: null }, 'webp', 4096)
  if (!planned || !planned.ok) throw new Error('transformation attendue')
  const source = new Readable({ read() { this.destroy(new Error('connexion coupée')) } })
  await expect(imageHandler.transform!(source, planned.plan)).rejects.toThrow('connexion coupée')
})

describe('GET /m/ (h3 réel, connexion persistante)', () => {
  let server: Server
  let port: number

  beforeAll(async () => {
    // h3 : celui de Nuxt (pas une dépendance directe du core) ; ses fonctions sont des imports automatiques de Nitro.
    const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3') as typeof import('h3')
    for (const [name, value] of Object.entries(h3)) if (typeof value === 'function') vi.stubGlobal(name, value)
    vi.stubGlobal('useRuntimeConfig', () => ({ media: { transform: {}, videoProcessing: {} }, videoProcessing: {}, session: {} }))
    vi.stubGlobal('isDemoVisitorMedia', async () => false)
    const { default: handler } = await import('../server/routes/m/[...path]')
    const app = h3.createApp()
    app.use(h3.createRouter().use('/m/**:path', handler as never))
    server = createServer(h3.toNodeListener(app))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    mocks.begin.mockClear()
    errors.mockClear()
  })

  const media = (storageKey: string) => ({
    id: 'cmmedia0001', version: 1, kind: 'VIDEO', visibility: 'PUBLIC', deletedAt: null, projectId: null, createdAt: new Date(),
    storageKey, size: 1000, checksum: 'c'.repeat(64), mimeType: 'video/mp4', originalName: 'a.mp4', processingState: null, metadata: {}, renditions: [], streams: [],
  })

  /** Réponse, ou `cut` si la connexion est coupée avant la fin ; un client bloqué fait échouer le test (délai). */
  function get(key: string, headers: Record<string, string> = {}, method = 'GET') {
    mocks.media = media(key)
    return new Promise<{ status: number, headers: Record<string, unknown>, body: string, cut: boolean }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/m/cmmedia0001/v1/a.mp4', headers: { connection: 'keep-alive', ...headers }, method }, (res) => {
        let body = ''
        const done = (cut: boolean) => resolve({ status: res.statusCode!, headers: res.headers, body, cut })
        res.on('data', (chunk) => { body += chunk })
        res.on('end', () => done(false))
        res.on('error', () => done(true))
      })
      req.on('error', reject)
      req.setTimeout(3000, () => req.destroy(new Error('client bloqué')))
      req.end()
    })
  }

  it('fichier présent : inchangé, en entier et par plage', async () => {
    const full = await get('originals/ok.mp4')
    expect([full.status, full.body.length, full.headers['content-length'], full.headers.etag]).toEqual([200, 1000, '1000', `"${'c'.repeat(32)}"`])
    const range = await get('originals/ok.mp4', { range: 'bytes=990-' })
    expect([range.status, range.body.length, range.headers['content-range']]).toEqual([206, 10, 'bytes 990-999/1000'])
    expect((await get('originals/ok.mp4', {}, 'HEAD')).status).toBe(200)
    expect(mocks.begin.mock.calls).toEqual([[0], [990]])
    expect(errors).not.toHaveBeenCalled()
  })

  it.each([['GET', {}], ['GET', { range: 'bytes=0-99' }], ['HEAD', {}]])('fichier absent (%s %o) : 404 sans en-têtes du fichier, jamais en cache', async (method, headers) => {
    const response = await get(`originals/none-${method}-${Object.keys(headers).length}.mp4`, headers, method)
    expect(response.status).toBe(404)
    expect(response.headers['cache-control']).toBe('no-store')
    for (const name of ['etag', 'content-range', 'content-disposition', 'accept-ranges']) expect(response.headers[name], name).toBeUndefined()
    expect(response.headers['content-length']).not.toBe('1000')
    // Ni comptée comme une diffusion, ni révélée au client ; signalée à l'exploitant.
    expect(mocks.begin).not.toHaveBeenCalled()
    expect(response.body).not.toContain('originals/')
    expect(String(errors.mock.calls[0]?.[0])).toContain(`originals/none-${method}`)
  })

  it('un fichier absent très demandé n\'est signalé qu\'une fois', async () => {
    for (let i = 0; i < 3; i++) await get('originals/popular.mp4')
    expect(errors.mock.calls.filter(([message]) => String(message).includes('popular'))).toHaveLength(1)
  })

  it('fichier tronqué : connexion coupée, le client n\'attend pas la suite', async () => {
    const response = await get('originals/short.mp4')
    expect([response.status, response.cut]).toEqual([200, true])
    expect(String(errors.mock.calls[0]?.[0])).toContain('400 octets lus sur 1000')
  })

  it('lecture interrompue en cours d\'envoi : connexion coupée', async () => {
    const working = mocks.storage
    let reads = 0
    mocks.storage = { getStream: async () => new Readable({ read() { setTimeout(() => (reads++ === 0 ? this.push('x'.repeat(100)) : this.destroy(new Error('panne'))), 20) } }) }
    try {
      expect(await get('originals/broken.mp4')).toMatchObject({ status: 200, cut: true })
    }
    finally {
      mocks.storage = working
    }
  })
})
