import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '../server/generated/prisma/sqlite/client'
import { formatUploadLimit, parseUploadComplete, parseUploadOffset, UPLOAD_PIECE_MIN, UPLOAD_SESSION_TTL_MS } from '../shared/utils/uploads'
import { memoryDatabase } from './fixtures/sqlite'

/**
 * Envois reprenables (.claude/architecture-resumable-uploads.md) : vraies requêtes HTTP (coupées au milieu s'il le
 * faut), vraie base SQLite et vrai dossier de morceaux. Seul le circuit d'envoi habituel (analyse, préparation) est
 * remplacé : il a ses propres tests, et c'est lui qui reçoit ici le fichier rassemblé.
 */

const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3') as typeof import('h3')

const MIB = 1024 * 1024
const mocks = vi.hoisted(() => ({
  settings: { chunkSize: 1024 * 1024, stagingRoot: '', stagingMax: 1024 ** 3 },
  created: [] as { id?: string, checksum: string, size: number, filename: string, input: unknown, provenance: unknown, tagIds?: readonly string[] }[],
  replaced: [] as { id: string, size: number }[],
  /** Erreur de la prochaine fin d'envoi (file pleine, fichier illisible…). */
  failure: null as unknown,
  /** Attente pendant la création (fin d'envoi concurrente). */
  gate: null as Promise<void> | null,
  prisma: null as unknown,
}))

vi.mock('../server/lib/uploads/settings', async importOriginal => ({ ...await importOriginal<object>(), useUploadSessionSettings: () => mocks.settings }))
vi.mock('../server/lib/video-processing/status', () => ({ videoProcessingActive: async () => false }))
vi.mock('../server/lib/media/service', () => ({
  findMedia: async (id: string) => (mocks.prisma as PrismaClient).media.findUnique({ where: { id } }),
  createMedia: async (space: { id?: string }, upload: { path: string, size: number, checksum: string, filename: string }, input: object, provenance: object, options: { id: string, tagIds?: readonly string[] }) => {
    await mocks.gate
    if (mocks.failure) throw mocks.failure
    const checksum = createHash('sha256').update(await readFile(upload.path)).digest('hex')
    mocks.created.push({ id: options.id, checksum, size: upload.size, filename: upload.filename, input, provenance, tagIds: options.tagIds })
    return (mocks.prisma as PrismaClient).media.create({ data: { id: options.id, projectId: space.id ?? null, kind: 'IMAGE', storageKey: `originals/${options.id}`, originalName: upload.filename, mimeType: 'image/png', size: upload.size, checksum } })
  },
  replaceMediaFile: async (media: { id: string }, upload: { size: number }) => {
    if (mocks.failure) throw mocks.failure
    mocks.replaced.push({ id: media.id, size: upload.size })
    return media
  },
}))

const { patchUpload } = await import('../server/lib/uploads/append')
const { toUploadView, setUploadHeaders } = await import('../server/lib/uploads/http')
const sessions = await import('../server/lib/uploads/sessions')
const { isClosingError } = await import('../server/lib/uploads/errors')
const { resolveUploadSessionSettings } = await vi.importActual<typeof import('../server/lib/uploads/settings')>('../server/lib/uploads/settings')
const { closeUpload, cancelUpload, findUpload, listOpenUploads, openUpload, principalUploadOwner, purgeUploads, uploadStatus, userUploadOwner } = sessions

const USER = userUploadOwner('cmuser000001')
const CONTEXT = { provenance: { userId: 'cmuser000001' }, actor: { type: 'user', id: 'cmuser000001' } } as const
const REQUEST = { input: { title: 'Plage' }, tagIds: [], sourceRef: null, types: null, maxSize: null }

/** PNG plausible pour la reconnaissance du type (signature), au contenu aléatoire. */
function png(size: number): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]), Buffer.from('IHDR'), randomBytes(size - 16)])
}

let prisma: PrismaClient
let server: Server
let port: number
let stagingRoot: string

beforeAll(async () => {
  stagingRoot = await mkdtemp(join(tmpdir(), 'surge-media-test-pieces-'))
  mocks.settings = { ...mocks.settings, stagingRoot }
  for (const name of ['createError', 'setResponseHeader', 'setResponseHeaders', 'setResponseStatus', 'getRequestHeader', 'getRouterParam'] as const) vi.stubGlobal(name, h3[name])
  vi.stubGlobal('useRuntimeConfig', () => ({ media: { maxUploadSize: 25 * MIB, maxVideoUploadSize: 512 * MIB, storage: { driver: 'local', root: stagingRoot } } }))
  vi.stubGlobal('usePrisma', async () => prisma)
  vi.stubGlobal('isUniqueViolation', (error: unknown) => (error as { code?: string } | null)?.code === 'P2002')
  vi.stubGlobal('spaceFor', (id: string | null) => (id ? { type: 'project', id } : { type: 'library' }))
  const app = h3.createApp()
  app.use(h3.eventHandler(async (event) => {
    const session = await findUpload(event.path.slice(1), USER)
    const { session: current, media } = await patchUpload(event, session, CONTEXT)
    setUploadHeaders(event, current)
    h3.setResponseStatus(event, media ? 201 : 204)
    return media ? { id: media.id } : null
  }))
  server = createServer(h3.toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

beforeEach(async () => {
  prisma = await memoryDatabase() as PrismaClient
  Object.assign(mocks, { created: [], replaced: [], failure: null, gate: null, prisma })
  // Même dossier pour tous les tests (le serveur le garde ouvert), vidé à chaque fois.
  await rm(join(stagingRoot, 'uploads'), { recursive: true, force: true })
  mocks.settings = { chunkSize: MIB, stagingRoot, stagingMax: 1024 ** 3 }
})

afterEach(async () => {
  await prisma.$disconnect()
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
  await rm(stagingRoot, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

interface Reply { status: number, headers: IncomingHttpHeaders, body: { id?: string, data?: { code?: string, offset?: number, maxSize?: number } } }

/** PATCH réel ; `cutAfter` : connexion coupée après ce nombre d'octets (aucune réponse). */
function patch(id: string, offset: number, body: Buffer, options: { complete?: boolean, type?: string, headers?: Record<string, string>, cutAfter?: number } = {}): Promise<Reply | null> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: `/${id}`,
      method: 'PATCH',
      agent: false,
      headers: {
        'Content-Type': options.type ?? 'application/partial-upload',
        'Content-Length': String(body.length),
        'Upload-Offset': String(offset),
        ...(options.complete ? { 'Upload-Complete': '?1' } : {}),
        ...options.headers,
      },
    }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: response.statusCode!, headers: response.headers, body: text ? JSON.parse(text) : {} })
      })
    })
    request.on('error', error => (options.cutAfter === undefined ? reject(error) : resolve(null)))
    if (options.cutAfter === undefined) request.end(body)
    else request.write(body.subarray(0, options.cutAfter), () => setTimeout(() => request.destroy(), 150))
  })
}

const open = (file: Buffer, overrides: Partial<Parameters<typeof openUpload>[0]> = {}) =>
  openUpload({ projectId: null, owner: USER, filename: 'plage.png', size: file.length, request: REQUEST, ...overrides })
const reload = (id: string) => prisma.uploadSession.findUniqueOrThrow({ where: { id }, include: { pieces: { orderBy: { offset: 'asc' } } } })
/** Objets encore présents dans le dossier des morceaux (le dossier d'un envoi peut subsister, vide). */
const stored = async () => (await readdir(stagingRoot, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).length
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
/** Fichier envoyé en entier, sauf la fin de l'envoi. */
async function sendAll(id: string, file: Buffer): Promise<void> {
  for (let offset = 0; offset < file.length; offset += MIB) expect((await patch(id, offset, file.subarray(offset, offset + MIB)))?.status).toBe(204)
}

describe('réglages et en-têtes', () => {
  it('valeurs absentes, hors bornes ou invalides', () => {
    const warn = vi.fn()
    expect(resolveUploadSessionSettings({}, warn)).toEqual({ chunkSize: 16 * MIB, stagingRoot: null, stagingMax: 10 * 1024 * MIB })
    expect(resolveUploadSessionSettings({ uploadChunkSize: '', uploadStagingRoot: '  ', uploadStagingMax: '' }, warn).stagingRoot).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    expect(resolveUploadSessionSettings({ uploadChunkSize: 10 }, warn).chunkSize).toBe(MIB)
    expect(resolveUploadSessionSettings({ uploadChunkSize: '209715200' }, warn).chunkSize).toBe(95 * MIB)
    expect(resolveUploadSessionSettings({ uploadChunkSize: 'grand' }, warn).chunkSize).toBe(16 * MIB)
    // Un plafond plus petit qu'un morceau refuserait tout.
    expect(resolveUploadSessionSettings({ uploadStagingMax: 5 }, warn).stagingMax).toBe(16 * MIB)
    expect(warn).toHaveBeenCalledTimes(4)
  })

  it('Upload-Offset, Upload-Complete et Upload-Limit', () => {
    expect(['0', ' 42 ', '16777216'].map(parseUploadOffset)).toEqual([0, 42, 16777216])
    expect([undefined, '', '-1', '1.5', '0x10', '1e3'].map(parseUploadOffset)).toEqual([null, null, null, null, null, null])
    expect([undefined, '?0', '?1', 'true', '1'].map(parseUploadComplete)).toEqual([false, false, true, null, null])
    expect(formatUploadLimit({ chunkSize: 100, maxAge: 59.9 })).toBe(`max-append-size=100, min-append-size=${UPLOAD_PIECE_MIN}, max-age=59`)
  })
})

describe('envoi en morceaux', () => {
  it('fichier rassemblé à l\'identique, réservé à l\'avance, morceaux supprimés ensuite', async () => {
    const file = png(2.5 * MIB)
    const session = await open(file, { checksum: sha256(file) })
    const first = await patch(session.id, 0, file.subarray(0, MIB))
    expect([first?.status, first?.headers['upload-offset'], first?.headers['upload-complete']]).toEqual([204, String(MIB), '?0'])
    expect(toUploadView(await reload(session.id))).toMatchObject({ status: 'receiving', offset: MIB, mediaId: null, error: null })
    await patch(session.id, MIB, file.subarray(MIB, 2 * MIB))
    expect(await stored()).toBe(2)
    const last = await patch(session.id, 2 * MIB, file.subarray(2 * MIB), { complete: true })
    expect([last?.status, last?.body.id, last?.headers['upload-complete']]).toEqual([201, session.mediaId, '?1'])
    expect(mocks.created).toEqual([expect.objectContaining({ id: session.mediaId, checksum: sha256(file), size: file.length, filename: 'plage.png', input: { title: 'Plage' } })])
    expect(await stored()).toBe(0)
    expect(toUploadView(await reload(session.id))).toMatchObject({ status: 'completed', mediaId: session.mediaId, offset: file.length })
    expect((await reload(session.id)).pieces).toEqual([])
  })

  it('connexion coupée : ce qui est arrivé est gardé à partir de 64 Kio, et l\'envoi repart de là', async () => {
    const file = png(1.5 * MIB)
    const session = await open(file)
    expect(await patch(session.id, 0, file.subarray(0, MIB), { cutAfter: 300 * 1024 })).toBeNull()
    await vi.waitFor(async () => expect((await reload(session.id)).offset).toBeGreaterThan(0), { timeout: 5000 })
    const { offset, pieces } = await reload(session.id)
    expect(offset).toBe(300 * 1024)
    expect(pieces.map(piece => [piece.offset, piece.size])).toEqual([[0, offset]])
    // Trop peu pour être gardé : le décalage ne bouge pas.
    await patch(session.id, offset, file.subarray(offset, offset + MIB), { cutAfter: 20 * 1024 })
    await new Promise(resolve => setTimeout(resolve, 200))
    expect((await reload(session.id)).offset).toBe(offset)
    await patch(session.id, offset, file.subarray(offset, offset + MIB))
    const last = await patch(session.id, offset + MIB, file.subarray(offset + MIB), { complete: true })
    expect(last?.status).toBe(201)
    expect(mocks.created[0]!.checksum).toBe(sha256(file))
  })

  it('mauvais décalage : 409 avec le bon ; deux envois simultanés : un seul avance', async () => {
    const file = png(2 * MIB)
    const session = await open(file)
    const wrong = await patch(session.id, 500, file.subarray(500, 500 + MIB))
    expect([wrong?.status, wrong?.body.data, wrong?.headers['upload-offset']]).toEqual([409, { code: 'UPLOAD_OFFSET_MISMATCH', offset: 0 }, '0'])
    const replies = await Promise.all([0, 1].map(() => patch(session.id, 0, file.subarray(0, MIB))))
    expect(replies.map(reply => reply?.status).sort()).toEqual([204, 409])
    const loser = replies.find(reply => reply?.status === 409)
    expect(loser?.body.data).toEqual({ code: 'UPLOAD_OFFSET_MISMATCH', offset: MIB })
    expect((await reload(session.id)).pieces).toHaveLength(1)
    expect(await stored()).toBe(1)
  })

  it('requêtes mal formées : 400, sans fermer l\'envoi', async () => {
    const file = png(2 * MIB)
    const session = await open(file)
    const piece = file.subarray(0, MIB)
    const refused = [
      await patch(session.id, 0, piece, { type: 'application/octet-stream' }),
      await patch(session.id, 0, piece, { headers: { 'Upload-Offset': 'zéro'.normalize('NFD').replace(/[^a-z]/g, '') } }),
      await patch(session.id, 0, piece, { headers: { 'Upload-Complete': 'oui' } }),
      await patch(session.id, 0, file.subarray(0, 1000)),
      await patch(session.id, 0, file),
      await patch(session.id, 0, piece, { complete: true }),
      await patch(session.id, 0, Buffer.alloc(0), { complete: true }),
    ]
    expect(refused.map(reply => [reply?.status, reply?.body.data?.code])).toEqual(refused.map(() => [400, 'INVALID_REQUEST']))
    expect(await reload(session.id)).toMatchObject({ status: 'RECEIVING', offset: 0 })
  })

  it('type refusé dès les premiers octets : 415, envoi fermé, même réponse ensuite', async () => {
    const file = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(MIB)])
    const session = await open(file)
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await patch(session.id, 0, file.subarray(0, MIB))
      expect([reply?.status, reply?.body.data?.code]).toEqual([415, 'UNSUPPORTED_TYPE'])
    }
    expect(toUploadView(await reload(session.id))).toMatchObject({ status: 'failed', error: 'UNSUPPORTED_TYPE', mediaId: null })
    expect(await stored()).toBe(0)
  })

  it('limite du genre connue au premier morceau : 413 pour une image trop lourde, annoncée comme une vidéo', async () => {
    const file = png(MIB)
    const session = await open(file, { size: 30 * MIB })
    const reply = await patch(session.id, 0, file)
    expect([reply?.status, reply?.body.data]).toEqual([413, { code: 'FILE_TOO_LARGE', maxSize: 25 * MIB }])
    expect((await reload(session.id)).status).toBe('FAILED')
  })
})

describe('fin d\'envoi', () => {
  it('panne passagère : fichier gardé, un PATCH vide relance la fin', async () => {
    const file = png(1.5 * MIB)
    const session = await open(file)
    await sendAll(session.id, file)
    mocks.failure = h3.createError({ statusCode: 503, data: { code: 'SERVER_BUSY', retryAfter: 5 } })
    expect((await patch(session.id, file.length, Buffer.alloc(0), { complete: true }))?.status).toBe(503)
    expect(toUploadView(await reload(session.id))).toMatchObject({ status: 'receiving', offset: file.length })
    mocks.failure = null
    expect((await patch(session.id, file.length, Buffer.alloc(0), { complete: true }))?.status).toBe(201)
    expect(mocks.created).toHaveLength(1)
  })

  it('réponse perdue : le même appel rend le même média, sans doublon', async () => {
    const file = png(MIB)
    const session = await open(file)
    await patch(session.id, 0, file, { complete: true })
    const again = await patch(session.id, file.length, Buffer.alloc(0), { complete: true })
    expect([again?.status, again?.body.id]).toEqual([201, session.mediaId])
    // Client qui n'a pas vu la réponse du dernier morceau et le renvoie : 409 avec le décalage final.
    expect((await patch(session.id, 0, file, { complete: true }))?.body.data).toEqual({ code: 'UPLOAD_OFFSET_MISMATCH', offset: file.length })
    expect(mocks.created).toHaveLength(1)
  })

  it('empreinte différente ou morceau perdu : envoi fermé', async () => {
    const file = png(MIB)
    const altered = await open(file, { checksum: 'a'.repeat(64) })
    expect((await patch(altered.id, 0, file, { complete: true }))?.body.data?.code).toBe('CHECKSUM_MISMATCH')
    expect(toUploadView(await reload(altered.id)).error).toBe('CHECKSUM_MISMATCH')

    const lost = await open(file)
    await sendAll(lost.id, file)
    await rm(join(stagingRoot, 'uploads', lost.id), { recursive: true })
    const reply = await patch(lost.id, file.length, Buffer.alloc(0), { complete: true })
    expect([reply?.status, reply?.body.data?.code]).toEqual([404, 'UPLOAD_NOT_FOUND'])
    expect((await reload(lost.id)).status).toBe('FAILED')
    expect(mocks.created).toEqual([])
  })

  it('une seule fin à la fois ; bail échu : reprise, et média déjà créé retrouvé', async () => {
    const file = png(MIB)
    const session = await open(file)
    await sendAll(session.id, file)
    let release!: () => void
    mocks.gate = new Promise(resolve => (release = resolve))
    const running = patch(session.id, file.length, Buffer.alloc(0), { complete: true })
    await vi.waitFor(async () => expect((await reload(session.id)).status).toBe('COMPLETING'))
    expect(uploadStatus(await reload(session.id))).toBe('completing')
    expect((await patch(session.id, file.length, Buffer.alloc(0), { complete: true }))?.body.data?.code).toBe('UPLOAD_IN_PROGRESS')
    await expect(cancelUpload(await reload(session.id))).rejects.toMatchObject({ data: { code: 'UPLOAD_IN_PROGRESS' } })
    release()
    expect((await running)?.status).toBe(201)

    // Processus arrêté juste après la création : état « en cours », bail échu.
    await prisma.uploadSession.update({ where: { id: session.id }, data: { status: 'COMPLETING', lockedBy: 'mort', leaseUntil: new Date(Date.now() - 1000) } })
    expect(uploadStatus(await reload(session.id))).toBe('receiving')
    const again = await patch(session.id, file.length, Buffer.alloc(0), { complete: true })
    expect([again?.status, again?.body.id]).toEqual([201, session.mediaId])
    expect(mocks.created).toHaveLength(1)
  })

  it('étiquettes supprimées pendant l\'envoi : écartées', async () => {
    const file = png(MIB)
    const tag = await prisma.tag.create({ data: { name: 'Mer', slug: 'mer', color: 'blue', nameKey: 'mer' } })
    const session = await open(file, { request: { ...REQUEST, tagIds: [tag.id, 'cmtagdisparue'] } })
    await patch(session.id, 0, file, { complete: true })
    expect(mocks.created[0]!.tagIds).toEqual([tag.id])
  })

  it('remplacement : fichier remis au média existant ; média disparu : 404', async () => {
    const file = png(MIB)
    const media = await prisma.media.create({ data: { kind: 'IMAGE', storageKey: 'originals/a', originalName: 'a.png', mimeType: 'image/png', size: 1, checksum: 'x' } })
    const session = await open(file, { replaced: media, request: { ...REQUEST, input: {} } })
    expect(toUploadView(session).mediaId).toBe(media.id)
    expect((await patch(session.id, 0, file, { complete: true }))?.body.id).toBe(media.id)
    expect(mocks.replaced).toEqual([{ id: media.id, size: file.length }])

    const orphan = await open(file, { replaced: media })
    await sendAll(orphan.id, file)
    await prisma.media.delete({ where: { id: media.id } })
    expect((await patch(orphan.id, file.length, Buffer.alloc(0), { complete: true }))?.body.data?.code).toBe('MEDIA_NOT_FOUND')
  })

  it('remplacement par un autre genre : refusé dès le premier morceau', async () => {
    const file = png(MIB)
    const media = await prisma.media.create({ data: { kind: 'VIDEO', storageKey: 'originals/v', originalName: 'v.mp4', mimeType: 'video/mp4', size: 1, checksum: 'x' } })
    const session = await open(file, { replaced: media })
    expect((await patch(session.id, 0, file, { complete: true }))?.body.data?.code).toBe('KIND_MISMATCH')
  })

  it('erreurs qui ferment un envoi, et celles qui le laissent ouvert', () => {
    const error = (statusCode: number, code: string) => h3.createError({ statusCode, data: { code } })
    expect([error(415, 'UNSUPPORTED_TYPE'), error(422, 'UNREADABLE_FILE'), error(409, 'SOURCE_REF_EXISTS'), error(404, 'FOLDER_NOT_FOUND')].every(isClosingError)).toBe(true)
    expect([error(503, 'SERVER_BUSY'), error(409, 'VERSION_CONFLICT'), error(429, 'DEMO_QUOTA'), error(408, 'UPLOAD_TIMEOUT'), new Error('S3'), h3.createError({ statusCode: 400 }), null].some(isClosingError)).toBe(false)
  })
})

describe('auteur, plafonds et place', () => {
  const principal = (jti: string, subject: string | null, issuer = 'cmsecret0001') =>
    ({ credential: { id: issuer }, delegated: { jti, subject } }) as unknown as Parameters<typeof principalUploadOwner>[0]

  it('un envoi n\'existe que pour son auteur ; un jeton délégué renouvelé pour le même sujet le continue', async () => {
    const session = await open(png(MIB), { owner: principalUploadOwner(principal('jti-1', 'user-42')) })
    expect((await findUpload(session.id, principalUploadOwner(principal('jti-2', 'user-42')))).id).toBe(session.id)
    const secret = { credential: { id: 'cmsecret0001' }, delegated: null } as unknown as Parameters<typeof principalUploadOwner>[0]
    for (const other of [principal('jti-1', 'USER-42'), principal('jti-1', null), principal('jti-1', 'user-42', 'cmsecret0002'), secret]) {
      await expect(findUpload(session.id, principalUploadOwner(other))).rejects.toMatchObject({ statusCode: 404, data: { code: 'UPLOAD_NOT_FOUND' } })
    }
    await expect(findUpload(session.id, USER)).rejects.toMatchObject({ statusCode: 404 })
    await expect(findUpload('../../etc', USER)).rejects.toMatchObject({ statusCode: 404 })
    expect(await listOpenUploads(USER)).toEqual([])
  })

  it('20 envois ouverts par sujet, 100 par identifiant d\'API ; un envoi fermé libère sa place', async () => {
    const file = png(MIB)
    const owner = principalUploadOwner(principal('jti-1', 'user-42'))
    const opened = []
    for (let index = 0; index < 20; index++) opened.push(await open(file, { owner }))
    await expect(open(file, { owner })).rejects.toMatchObject({ statusCode: 429, data: { code: 'TOO_MANY_UPLOADS', max: 20 } })
    await open(file, { owner: principalUploadOwner(principal('jti-9', 'user-43')) })
    await cancelUpload(opened[0]!)
    await open(file, { owner })
    for (let index = 21; index < 100; index++) await open(file, { owner: principalUploadOwner(principal(`jti-x${index}`, null)) })
    await expect(open(file, { owner: principalUploadOwner(principal('jti-z', 'user-44')) })).rejects.toMatchObject({ data: { code: 'TOO_MANY_UPLOADS', max: 100 } })
  })

  it('taille et types connus d\'avance : refusés à l\'ouverture', async () => {
    const file = png(MIB)
    await expect(open(file, { size: 600 * MIB })).rejects.toMatchObject({ statusCode: 413, data: { maxSize: 512 * MIB } })
    await expect(open(file, { request: { ...REQUEST, maxSize: 1000 } })).rejects.toMatchObject({ statusCode: 413, data: { maxSize: 1000 } })
    await expect(open(file, { request: { ...REQUEST, types: ['video/x-matroska'] } })).rejects.toMatchObject({ statusCode: 415 })
    await expect(open(file, { size: 30 * MIB, replaced: { id: 'cmimage00001', kind: 'IMAGE' } })).rejects.toMatchObject({ statusCode: 413, data: { maxSize: 25 * MIB } })
  })

  it('volume en attente compté sur les octets reçus : 503, l\'envoi reste ouvert', async () => {
    const file = png(2 * MIB)
    mocks.settings = { ...mocks.settings, stagingMax: 2.5 * MIB }
    const first = await open(file)
    // Annoncer sans rien envoyer ne bloque personne.
    const second = await open(file)
    await sendAll(first.id, file)
    const reply = await patch(second.id, 0, file.subarray(0, MIB))
    expect([reply?.status, reply?.body.data?.code]).toEqual([503, 'UPLOAD_STORAGE_FULL'])
    await expect(open(file)).rejects.toMatchObject({ statusCode: 503 })
    expect((await patch(first.id, file.length, Buffer.alloc(0), { complete: true }))?.status).toBe(201)
    expect((await patch(second.id, 0, file.subarray(0, MIB)))?.status).toBe(204)
  })
})

describe('annulation et purge', () => {
  const grantOwner = { ...USER, grantId: 'jti-quota' }
  const uses = async () => (await prisma.delegatedTokenUsage.findUnique({ where: { jti: 'jti-quota' } }))?.uploads
  beforeEach(async () => {
    await prisma.delegatedTokenUsage.create({ data: { jti: 'jti-quota', uploads: 3, expiresAt: new Date(Date.now() + 60_000) } })
  })

  it('annulation : morceaux et ligne supprimés, place du jeton rendue une fois ; un média créé reste', async () => {
    const file = png(1.5 * MIB)
    const session = await open(file, { owner: grantOwner })
    await patch(session.id, 0, file.subarray(0, MIB))
    await cancelUpload(await reload(session.id))
    expect([await prisma.uploadSession.count(), await prisma.uploadPiece.count(), await stored(), await uses()]).toEqual([0, 0, 0, 2])
    expect(await closeUpload(session, null)).toBe(false)
    expect(await uses()).toBe(2)

    const done = await open(file.subarray(0, MIB), { owner: grantOwner })
    await patch(done.id, 0, file.subarray(0, MIB), { complete: true })
    await cancelUpload(await reload(done.id))
    expect([await prisma.media.count(), await prisma.uploadSession.count(), await uses()]).toEqual([1, 0, 2])
  })

  it('purge : envois expirés seulement, jamais une fin en cours', async () => {
    const file = png(1.5 * MIB)
    const expired = await open(file, { owner: grantOwner })
    await patch(expired.id, 0, file.subarray(0, MIB))
    const active = await open(file)
    await patch(active.id, 0, file.subarray(0, MIB))
    const completing = await open(file)
    const later = new Date(Date.now() + UPLOAD_SESSION_TTL_MS + 60_000)
    await prisma.uploadSession.update({ where: { id: active.id }, data: { expiresAt: new Date(later.getTime() + 60_000) } })
    await prisma.uploadSession.update({ where: { id: completing.id }, data: { status: 'COMPLETING', lockedBy: 'x', leaseUntil: new Date(later.getTime() + 60_000) } })
    expect(await purgeUploads(new Date())).toBe(0)
    expect(await purgeUploads(later)).toBe(1)
    expect((await prisma.uploadSession.findMany({ select: { id: true } })).map(row => row.id).sort()).toEqual([active.id, completing.id].sort())
    expect([await stored(), await uses()]).toEqual([1, 2])
    await expect(findUpload(active.id, USER, new Date(later.getTime() + 120_000))).rejects.toMatchObject({ statusCode: 404 })
  })
})
