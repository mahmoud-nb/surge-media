import { Readable } from 'node:stream'
import sharp from 'sharp'
import { thumbHashToAverageRGBA, thumbHashToRGBA } from 'thumbhash'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mediaEtag, toApiMedia } from '../server/lib/api/serializers'
import { computePlaceholder, flushPlaceholderRevisions, mediaPlaceholder, savePlaceholder } from '../server/lib/media/placeholder'
import { apiMediaSchema } from '../shared/schemas/api'

/**
 * Aperçus de chargement (.claude/architecture-integrations.md § 7 et § 9, partie IN-2) : calcul de la ThumbHash et
 * de la couleur depuis le `preview`, couleur nulle pour une image transparente, validité par version,
 * enregistrement sans changer la date du média, calcul au rendu du `preview` (et seulement lui), représentation
 * de l'API v1 et ETag.
 */

const storage = vi.hoisted(() => ({ objects: new Map<string, Buffer>() }))
vi.mock('../server/lib/storage', () => ({
  useMediaStorage: async () => ({
    getStream: async (key: string) => Readable.from(storage.objects.get(key)!),
    put: async (key: string, stream: Readable) => {
      const chunks: Buffer[] = []
      for await (const chunk of stream) chunks.push(Buffer.from(chunk))
      storage.objects.set(key, Buffer.concat(chunks))
    },
  }),
}))

beforeEach(() => {
  vi.stubGlobal('useRuntimeConfig', () => ({ media: { transform: {}, processing: { concurrency: 2, queue: 10 } } }))
  vi.stubGlobal('createError', (input: { statusCode: number, statusMessage: string, data?: unknown }) => Object.assign(new Error(input.statusMessage), input))
})

afterEach(async () => {
  await flushPlaceholderRevisions()
  storage.objects.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function plainImage(color: string, format: 'webp' | 'png' = 'webp', width = 480, height = 320): Promise<Buffer> {
  const image = sharp({ create: { width, height, channels: 3, background: color } })
  return format === 'webp' ? image.webp().toBuffer() : image.png().toBuffer()
}

/** Logo détouré : un carré opaque au centre d'un fond entièrement transparent. */
async function transparentLogo(): Promise<Buffer> {
  const square = await sharp({ create: { width: 120, height: 120, channels: 4, background: { r: 20, g: 90, b: 200, alpha: 1 } } }).png().toBuffer()
  return sharp({ create: { width: 480, height: 480, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: square, gravity: 'center' }])
    .webp()
    .toBuffer()
}

describe('computePlaceholder', () => {
  it('donne une ThumbHash courte et la couleur moyenne d\'une image opaque', async () => {
    const { thumbhash, color } = await computePlaceholder(await plainImage('#c03020'))
    const bytes = Buffer.from(thumbhash, 'base64')
    expect(bytes.length).toBeGreaterThan(15)
    expect(bytes.length).toBeLessThanOrEqual(25)
    expect(thumbhash.length).toBeLessThanOrEqual(36)
    expect(color).toMatch(/^[0-9a-f]{6}$/)
    const [r, g, b] = [0, 2, 4].map(index => Number.parseInt(color!.slice(index, index + 2), 16))
    // ThumbHash quantifie la couleur : à quelques unités près.
    expect(Math.abs(r! - 0xC0)).toBeLessThanOrEqual(8)
    expect(Math.abs(g! - 0x30)).toBeLessThanOrEqual(8)
    expect(Math.abs(b! - 0x20)).toBeLessThanOrEqual(8)
    // Se décode en une petite image (32 px au plus) au rapport de l'original.
    const decoded = thumbHashToRGBA(bytes)
    expect(Math.max(decoded.w, decoded.h)).toBeLessThanOrEqual(32)
    expect(decoded.w).toBeGreaterThan(decoded.h)
  })

  it('aucune couleur pour une image transparente (le fond d\'un logo ne se colore pas)', async () => {
    const { thumbhash, color } = await computePlaceholder(await transparentLogo())
    expect(color).toBeNull()
    expect(thumbHashToAverageRGBA(Buffer.from(thumbhash, 'base64')).a).toBeLessThan(0.99)
  })

  it('accepte une petite image sans l\'agrandir, et refuse un fichier illisible', async () => {
    const { color } = await computePlaceholder(await plainImage('#ffffff', 'png', 12, 8))
    expect([0, 2, 4].every(index => Number.parseInt(color!.slice(index, index + 2), 16) >= 0xF0)).toBe(true)
    await expect(computePlaceholder(Buffer.from('pas une image'))).rejects.toThrow()
  })
})

describe('validité par version', () => {
  const base = { version: 3, placeholder: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==', placeholderColor: 'c03020', placeholderVersion: 3 }

  it('servi seulement pour la version calculée', () => {
    expect(mediaPlaceholder(base)).toEqual({ thumbhash: base.placeholder, color: 'c03020' })
    expect(mediaPlaceholder({ ...base, version: 4 })).toBeNull()
    expect(mediaPlaceholder({ ...base, placeholder: null, placeholderVersion: null })).toBeNull()
    expect(mediaPlaceholder({ ...base, placeholderColor: null })).toEqual({ thumbhash: base.placeholder, color: null })
  })
})

describe('savePlaceholder', () => {
  const updatedAt = new Date('2026-12-01T08:00:00Z')
  const media = { id: 'cmmedia0001', version: 2, projectId: 'p1' }
  const value = { thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==', color: 'c03020' }

  function prismaStub(rows: Array<{ version: number, updatedAt: Date } | null>, counts: number[]) {
    const findUnique = vi.fn(async () => rows.shift() ?? null)
    const updateMany = vi.fn(async () => ({ count: counts.shift() ?? 0 }))
    const upsert = vi.fn(async () => ({}))
    vi.stubGlobal('usePrisma', async () => ({ media: { findUnique, updateMany }, cacheRevision: { upsert } }))
    return { findUnique, updateMany, upsert }
  }

  it('écrit l\'aperçu et la version en gardant la date du média, puis regroupe la révision de l\'espace', async () => {
    const { updateMany, upsert } = prismaStub([{ version: 2, updatedAt }], [1])
    expect(await savePlaceholder(media, value)).toBe(true)
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'cmmedia0001', version: 2, updatedAt },
      data: { placeholder: value.thumbhash, placeholderColor: 'c03020', placeholderVersion: 2, updatedAt },
    })
    // Deux médias du même espace : une seule révision écrite à la fin du délai.
    prismaStub([{ version: 1, updatedAt }], [1])
    await savePlaceholder({ id: 'cmmedia0002', version: 1, projectId: 'p1' }, value)
    expect(upsert).not.toHaveBeenCalled()
    await flushPlaceholderRevisions()
  })

  it('n\'écrit rien quand la version a changé entre-temps (aperçu déjà obsolète)', async () => {
    const { updateMany } = prismaStub([{ version: 3, updatedAt }], [1])
    expect(await savePlaceholder(media, value)).toBe(false)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('reprend après une écriture concurrente de la même ligne (date changée)', async () => {
    const later = new Date('2026-12-01T08:00:01Z')
    const { updateMany } = prismaStub([{ version: 2, updatedAt }, { version: 2, updatedAt: later }], [0, 1])
    expect(await savePlaceholder(media, value)).toBe(true)
    expect(updateMany).toHaveBeenCalledTimes(2)
    expect(updateMany.mock.lastCall![0]).toMatchObject({ where: { updatedAt: later }, data: { updatedAt: later } })
  })

  it('révisions écrites par espace à la fin du délai', async () => {
    const upsert = vi.fn(async () => ({}))
    let rows = [{ version: 2, updatedAt }, { version: 2, updatedAt }, { version: 2, updatedAt }]
    vi.stubGlobal('usePrisma', async () => ({
      media: { findUnique: async () => rows.shift() ?? null, updateMany: async () => ({ count: 1 }) },
      cacheRevision: { upsert },
    }))
    await savePlaceholder({ ...media, projectId: 'p1' }, value)
    await savePlaceholder({ ...media, id: 'b', projectId: 'p1' }, value)
    await savePlaceholder({ ...media, id: 'c', projectId: null }, value)
    rows = []
    await flushPlaceholderRevisions()
    expect(upsert.mock.calls.map(call => (call as unknown as [{ where: { scope: string } }])[0].where.scope).sort()).toEqual(['library', 'project:p1'])
  })
})

describe('calcul au rendu du `preview`', () => {
  const now = new Date('2026-12-01T08:00:00Z')
  const media = {
    id: 'cmmedia0001', projectId: 'p1', folderId: null, kind: 'IMAGE', visibility: 'PUBLIC', storageKey: 'originals/2026/12/a.jpg',
    version: 1, originalName: 'plage.jpg', mimeType: 'image/jpeg', size: 1234, checksum: 'a'.repeat(64), width: 800, height: 600,
    duration: null, title: null, altText: null, searchTitle: null, searchName: 'plage.jpg', searchAlt: null, metadata: null,
    focalX: null, focalY: null, posterKey: null, posterWidth: null, posterHeight: null, posterSize: null, posterTime: null,
    processingState: null, uploadedById: null, uploadedByTokenId: null, uploadSubject: null, duplicatedFromId: null, sourceRef: null,
    placeholder: null, placeholderColor: null, placeholderVersion: null, createdAt: now, updatedAt: now, deletedAt: null,
  }

  async function render(request: 'preview' | 'free') {
    storage.objects.set(media.storageKey, await sharp({ create: { width: 800, height: 600, channels: 3, background: '#2060a0' } }).jpeg().toBuffer())
    const updateMany = vi.fn(async () => ({ count: 1 }))
    vi.stubGlobal('usePrisma', async () => ({
      mediaVariant: { findUnique: async () => null, create: async () => ({}), count: async () => 0 },
      media: { findUnique: async () => ({ version: 1, updatedAt: now }), updateMany },
      cacheRevision: { upsert: async () => ({}) },
    }))
    const { previewRequest, resolveDeliverable } = await import('../server/lib/media/variants')
    const { parseTransformation } = await import('../shared/utils/transforms')
    const parsed = parseTransformation('w_300')
    if (!parsed.ok) throw new Error(parsed.message)
    const derived = request === 'preview'
      ? previewRequest()
      : { transformation: parsed.transformation, format: 'webp' as const, free: true }
    await resolveDeliverable(media as never, derived)
    return updateMany
  }

  it('le `preview` rendu donne l\'aperçu du média', async () => {
    const updateMany = await render('preview')
    expect(updateMany).toHaveBeenCalledTimes(1)
    const call = updateMany.mock.calls[0] as unknown as [{ data: { placeholder: string, placeholderColor: string, placeholderVersion: number } }]
    expect(call[0].data.placeholderVersion).toBe(1)
    expect(call[0].data.placeholderColor).toMatch(/^[0-9a-f]{6}$/)
  })

  it('un autre dérivé ne le calcule pas', async () => {
    expect(await render('free')).not.toHaveBeenCalled()
  })
})

describe('API v1', () => {
  const now = new Date('2026-12-01T08:00:00Z')
  const media = {
    id: 'cmmedia0001', projectId: 'p1', folderId: null, kind: 'IMAGE', visibility: 'PUBLIC', storageKey: 'originals/2026/12/a.jpg',
    version: 2, originalName: 'plage.jpg', mimeType: 'image/jpeg', size: 1234, checksum: 'a'.repeat(64), width: 800, height: 600,
    duration: null, title: null, altText: null, searchTitle: null, searchName: '', searchAlt: null, metadata: null, focalX: null, focalY: null,
    posterKey: null, posterWidth: null, posterHeight: null, posterSize: null, posterTime: null, textTracks: [], tags: [],
    processingState: null, renditions: [], streams: [], jobs: [], sourceRef: null,
    placeholder: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==', placeholderColor: 'c03020', placeholderVersion: 2,
    uploadedById: null, duplicatedFromId: null, createdAt: now, updatedAt: now, deletedAt: null,
  }

  it('champ `placeholder` valable, ou null quand il est obsolète, conforme au schéma', () => {
    const api = toApiMedia(media as never, 'https://media.example.com', 0)
    expect(api.placeholder).toEqual({ thumbhash: media.placeholder, color: 'c03020' })
    expect(apiMediaSchema.parse(api).placeholder).toEqual(api.placeholder)
    const stale = toApiMedia({ ...media, version: 3 } as never, 'https://media.example.com', 0)
    expect(stale.placeholder).toBeNull()
    expect(apiMediaSchema.safeParse(stale).success).toBe(true)
  })

  it('l\'ETag du détail change quand l\'aperçu apparaît, la date du média restant la même', () => {
    const before = mediaEtag({ ...media, placeholderVersion: null }, 0)
    const after = mediaEtag(media, 0)
    expect(after).not.toBe(before)
    expect(mediaEtag({ ...media, placeholderVersion: 1 }, 0)).toBe(before)
  })
})
