import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiDelegatedTokenBodySchema } from '../shared/schemas/api'
import type { ApiPrincipal } from '../server/lib/api/context'

/**
 * Jeton délégué limité à un dossier et ses sous-dossiers (.claude/architecture-browse.md, ED41 et ED42). Deux
 * filets : chaque route de l'API v1 est classée ici (une route ajoutée sans l'être fait échouer le test), et les
 * routes sont appelées avec un projet de quatre dossiers, dont deux hors de la part du jeton.
 *
 *   racine ─ mediaroot
 *   ├─ folderclienta ─ mediaclienta      ← dossier du jeton
 *   │  └─ folderaphotos ─ mediaphoto
 *   │     └─ foldera2026 ─ media2026
 *   └─ folderclientb ─ mediaclientb
 */

const mocks = vi.hoisted(() => ({ principal: null as unknown, folders: [] as unknown[] }))

vi.mock('../server/lib/storage', () => ({ useMediaStorage: vi.fn() }))
vi.mock('../server/lib/cache/revisions', () => ({
  getRevision: vi.fn(async () => Math.random()), getGlobalTagsRevision: vi.fn(async () => 0), bumpRevision: vi.fn(), bumpGlobalTagsRevision: vi.fn(),
  revisionScope: () => 'p1',
}))
vi.mock('../server/lib/projects/state', () => ({
  getProjectState: vi.fn(async (id: string) => (id === 'p1' ? { id: 'p1', archived: false, publicListing: true, origins: [], transformPolicy: 'presets' } : null)),
}))
vi.mock('../server/lib/access/credentials', () => ({
  credentialProjectScopes: vi.fn(async () => SCOPES), credentialLibraryScopes: () => [], isBrowserRequest: () => false,
  resolveCredential: vi.fn(), resolveCredentialById: vi.fn(), touchCredential: vi.fn(),
}))
vi.mock('../server/lib/media/service', () => ({
  updateMediaMetadata: vi.fn(async (media: object, input: object) => ({ ...media, ...input })),
  createMedia: vi.fn(async (_space: unknown, _upload: unknown, input: { folderId?: string | null }) => ({ ...MEDIA[0], folderId: input.folderId ?? null })),
  trashMedia: vi.fn(), replaceMediaFile: vi.fn(), duplicateMedia: vi.fn(),
}))
vi.mock('../server/lib/folders/service', async importOriginal => ({
  ...await importOriginal<object>(),
  createFolder: vi.fn(async (_space: unknown, input: { name: string, parentId: string | null }) => folder('created', input.parentId, input.name)),
  updateFolder: vi.fn(async (current: object, input: object) => ({ ...current, ...input })),
  deleteFolder: vi.fn(),
}))
vi.mock('../server/lib/tags/service', () => ({
  bulkTagMedia: vi.fn(async (_space: unknown, ids: string[]) => ({ updated: ids.length, skipped: 0 })),
  resolveTagSlugs: vi.fn(async () => ['t1']), resolveTags: vi.fn(), planMediaTags: vi.fn(), tagFilterWhere: vi.fn(async () => null),
  listTagRecords: vi.fn(async () => ({ tags: [], counts: null })),
}))
vi.mock('../server/lib/api/context', async importOriginal => ({
  ...await importOriginal<object>(),
  defineApiHandler: (handler: (event: unknown, principal: unknown) => unknown) => (event: unknown) => handler(event, mocks.principal),
}))
vi.mock('../server/lib/api/writes', async importOriginal => ({
  ...await importOriginal<object>(),
  withApiUpload: vi.fn(async (event: FakeEvent, _principal: unknown, task: (upload: unknown, options: unknown) => unknown) => task({ fields: event.fields ?? {} }, {})),
}))

const SCOPES = ['project:read', 'media:read', 'media:upload', 'media:write', 'media:delete']
const AT = new Date('2026-12-23T10:00:00Z')

function folder(id: string, parentId: string | null, name = id) {
  return { id, projectId: 'p1', parentId, name, createdAt: AT, updatedAt: AT }
}

const FOLDERS = [folder('folderclienta', null), folder('folderaphotos', 'folderclienta'), folder('foldera2026', 'folderaphotos'), folder('folderclientb', null)]

function media(id: string, folderId: string | null) {
  return {
    id, projectId: 'p1', folderId, kind: 'IMAGE', visibility: 'PRIVATE', storageKey: `originals/${id}.jpg`, version: 1, originalName: `${id}.jpg`, mimeType: 'image/jpeg',
    size: 10, checksum: 'a'.repeat(64), width: 10, height: 10, duration: null, title: null, altText: null, focalX: null, focalY: null, posterKey: null, posterWidth: null,
    posterHeight: null, posterTime: null, processingState: null, placeholder: null, placeholderColor: null, placeholderVersion: null, sourceRef: null,
    createdAt: AT, updatedAt: AT, deletedAt: null, textTracks: [], jobs: [], renditions: [], streams: [], tags: [],
  }
}

const MEDIA = [media('mediaroot', null), media('mediaclienta', 'folderclienta'), media('mediaphoto', 'folderaphotos'), media('media2026', 'foldera2026'), media('mediaclientb', 'folderclientb')]
const INSIDE = ['mediaclienta', 'mediaphoto', 'media2026']
const OUTSIDE = ['mediaroot', 'mediaclientb']

/** Conditions Prisma utilisées par ces lectures : égalité, `in`, `not`, `AND`, `OR`. */
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return ([] as Record<string, unknown>[]).concat(condition as never).every(part => matches(row, part))
    if (key === 'OR') return (condition as Record<string, unknown>[]).some(part => matches(row, part))
    if (condition && typeof condition === 'object') {
      const { in: list, ...rest } = condition as { in?: unknown[] }
      if (!list || Object.keys(rest).length > 0) throw new Error(`condition inconnue : ${key} ${JSON.stringify(condition)}`)
      return list.includes(row[key])
    }
    return row[key] === condition
  })
}

interface FakeEvent {
  params: Record<string, string>
  query?: Record<string, string>
  body?: unknown
  fields?: Record<string, string>
  headers: Record<string, string>
  context: Record<string, unknown>
  response: Record<string, string>
}

/** Jeton délégué limité à `folderId` (null : tout le projet), avec toutes les portées. */
function delegated(folderId: string | null, upload: object | null = null): ApiPrincipal {
  return {
    type: 'delegated',
    credential: { id: 'issuer', owner: null },
    delegated: { jti: 'jti', issuerId: 'issuer', projectId: 'p1', scopes: SCOPES, subject: 'folderclienta', origin: null, folderId, upload, issuedAt: AT, expiresAt: AT },
  } as unknown as ApiPrincipal
}

const LIMITED = delegated('folderclienta')
const ROUTES = import.meta.glob('../server/api/v1/projects/**/*.ts')

async function call(path: string, principal: ApiPrincipal, event: Partial<FakeEvent> = {}): Promise<{ result: never, response: Record<string, string> }> {
  mocks.principal = principal
  const load = ROUTES[`../server/api/v1/projects/[projectId]/${path}.ts`]
  if (!load) throw new Error(`route inconnue : ${path}`)
  const request: FakeEvent = { headers: {}, context: {}, response: {}, ...event, params: { projectId: 'p1', ...event.params } }
  const { default: handler } = await load() as { default: (event: FakeEvent) => Promise<never> }
  return { result: await handler(request), response: request.response }
}

beforeEach(() => {
  mocks.folders = [...FOLDERS]
  vi.stubGlobal('useRuntimeConfig', () => ({ siteUrl: '', media: { publicUrl: 'https://media.example.com', signingSecret: 'secret-de-test', previousSigningSecret: '' }, api: { rateLimit: { uploads: 60 } } }))
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('createError', (input: { statusMessage: string }) => Object.assign(new Error(input.statusMessage), input))
  vi.stubGlobal('getRouterParam', (event: FakeEvent, name: string) => event.params[name])
  vi.stubGlobal('getQuery', (event: FakeEvent) => event.query ?? {})
  vi.stubGlobal('readBody', async (event: FakeEvent) => event.body)
  vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()] ?? (name.toLowerCase() === 'content-type' ? 'application/json' : undefined))
  vi.stubGlobal('setResponseHeader', (event: FakeEvent, name: string, value: string) => { event.response[name] = value })
  vi.stubGlobal('setResponseHeaders', (event: FakeEvent, headers: Record<string, string>) => Object.assign(event.response, headers))
  vi.stubGlobal('appendResponseHeader', () => {})
  vi.stubGlobal('setResponseStatus', () => {})
  vi.stubGlobal('getRequestURL', () => new URL('https://media.example.com/'))
  vi.stubGlobal('getRequestIP', () => '203.0.113.1')
  vi.stubGlobal('demoVisibleMediaWhere', async () => null)
  vi.stubGlobal('recordAudit', async () => {})
  vi.stubGlobal('requestActor', () => ({ type: 'token' }))
  const rows = (where: Record<string, unknown>) => MEDIA.filter(row => matches(row, where))
  vi.stubGlobal('usePrisma', async () => ({
    folder: {
      findMany: async () => mocks.folders,
      findUnique: async ({ where }: { where: { id: string } }) => (mocks.folders as { id: string }[]).find(item => item.id === where.id) ?? null,
    },
    media: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => rows(where),
      findUnique: async ({ where }: { where: Record<string, unknown> }) => rows(where)[0] ?? null,
      count: async ({ where }: { where: Record<string, unknown> }) => rows(where).length,
    },
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const ids = (page: unknown) => (page as { items: { id: string }[] }).items.map(item => item.id).sort()
const MEDIA_404 = { code: 'MEDIA_NOT_FOUND' }
const FOLDER_404 = { statusCode: 404, data: { code: 'FOLDER_NOT_FOUND' } }

// ─── Classement ──────────────────────────────────────────────────────────────

/** Ce que chaque route v1 lit ou écrit, et ce qui la limite au dossier du jeton. */
const CLASSIFIED: Record<string, 'media' | 'folders' | 'tags' | 'refused' | string> = {
  '[...]': 'aucune donnée',
  'errors.get': 'aucune donnée',
  'openapi.json.get': 'aucune donnée',
  'me.get': 'décrit le jeton lui-même',
  'projects/index.get': 'le projet du jeton, sans médias',
  'projects/[projectId]/index.get': 'réglages du projet, sans médias',
  'projects/[projectId]/presets.get': 'préréglages, sans médias',
  'projects/[projectId]/events.post': 'écrit des compteurs et répond toujours 204 : ne révèle rien (une clé publique y a droit)',
  'projects/[projectId]/delegated-tokens.post': 'refused',
  'projects/[projectId]/stats/index.get': 'refused',
  'projects/[projectId]/stats/media.get': 'refused',
  'projects/[projectId]/stats/breakdown/[dimension].get': 'refused',
  'projects/[projectId]/media/[mediaId]/stats.get': 'refused',
  'projects/[projectId]/media/[mediaId]/duplicate.post': 'refused',
  'projects/[projectId]/tags/index.post': 'portée tags:manage, jamais déléguée',
  'projects/[projectId]/tags/[tagId].patch': 'portée tags:manage, jamais déléguée',
  'projects/[projectId]/tags/[tagId].delete': 'portée tags:manage, jamais déléguée',
  'projects/[projectId]/tags/index.get': 'tags',
  'projects/[projectId]/folders/index.get': 'folders',
  'projects/[projectId]/folders/index.post': 'folders',
  'projects/[projectId]/folders/[folderId].patch': 'folders',
  'projects/[projectId]/folders/[folderId].delete': 'folders',
  'projects/[projectId]/signed-urls.post': 'media',
  'projects/[projectId]/media/index.get': 'media',
  'projects/[projectId]/media/index.post': 'folders',
  'projects/[projectId]/media/tags.post': 'media',
  'projects/[projectId]/media/[mediaId]/index.get': 'media',
  'projects/[projectId]/media/[mediaId]/index.patch': 'media',
  'projects/[projectId]/media/[mediaId]/index.delete': 'media',
  'projects/[projectId]/media/[mediaId]/file.put': 'media',
  'projects/[projectId]/media/[mediaId]/poster.put': 'media',
  'projects/[projectId]/media/[mediaId]/poster.delete': 'media',
  'projects/[projectId]/media/[mediaId]/signed-url.post': 'media',
  'projects/[projectId]/media/[mediaId]/tracks/index.get': 'media',
  'projects/[projectId]/media/[mediaId]/tracks/index.post': 'media',
  'projects/[projectId]/media/[mediaId]/tracks/[trackId].patch': 'media',
  'projects/[projectId]/media/[mediaId]/tracks/[trackId].delete': 'media',
  'projects/[projectId]/uploads/index.post': 'media',
  'projects/[projectId]/uploads/[uploadId].get': 'envoi de l\'appelant seulement, dossier contrôlé à l\'ouverture',
  'projects/[projectId]/uploads/[uploadId].head': 'envoi de l\'appelant seulement, dossier contrôlé à l\'ouverture',
  'projects/[projectId]/uploads/[uploadId].patch': 'envoi de l\'appelant seulement, dossier contrôlé à l\'ouverture',
  'projects/[projectId]/uploads/[uploadId].delete': 'envoi de l\'appelant seulement, dossier contrôlé à l\'ouverture',
}

const API_DIR = fileURLToPath(new URL('../server/api/v1', import.meta.url))

function v1Routes(): Map<string, string> {
  const routes = new Map<string, string>()
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      else routes.set(relative(API_DIR, path).split(sep).join('/').replace(/\.ts$/, ''), readFileSync(path, 'utf8'))
    }
  }
  walk(API_DIR)
  return routes
}

describe('classement des routes de l\'API v1', () => {
  const routes = v1Routes()

  it('chaque route est classée, sans entrée périmée', () => {
    expect([...routes.keys()].sort()).toEqual(Object.keys(CLASSIFIED).sort())
  })

  it('une route de médias lit par l\'accès vérifié ; une route de dossiers passe par reach.ts ; les autres refusent un jeton délégué', () => {
    for (const [route, kind] of Object.entries(CLASSIFIED)) {
      const source = routes.get(route)!
      if (kind === 'media') expect(source, route).toMatch(/\b(?:findApiMedia|findApiMediaByIds|listApiMedia)\(access, /)
      if (kind === 'folders' || kind === 'tags') expect(source, route).toMatch(/\breach\b/)
      if (kind === 'refused') expect(/'x-credentials': \[([^\]]*)\]/.exec(source)?.[1], route).toBe('\'secret\', \'personal\'')
    }
  })
})

// ─── Lectures ────────────────────────────────────────────────────────────────

describe('lecture avec un jeton limité à un dossier', () => {
  it('liste et recherche : son dossier et ses sous-dossiers seulement, total compris', async () => {
    const { result } = await call('media/index.get', LIMITED, { query: { withTotal: 'true' } })
    expect(ids(result)).toEqual([...INSIDE].sort())
    expect((result as { total: number }).total).toBe(3)
    expect(ids((await call('media/index.get', delegated(null))).result)).toHaveLength(MEDIA.length)
  })

  it('identifiants demandés hors du dossier : absents de la réponse', async () => {
    const { result } = await call('media/index.get', LIMITED, { query: { ids: [...OUTSIDE, INSIDE[0]].join(',') } })
    expect(ids(result)).toEqual([INSIDE[0]])
  })

  it('`folder=root` désigne le dossier du jeton ; un dossier voisin ou parent est introuvable', async () => {
    const root = (await call('media/index.get', LIMITED, { query: { folder: 'root' } })).result as { items: { id: string, folderId: string | null }[] }
    expect(root.items.map(item => [item.id, item.folderId])).toEqual([['mediaclienta', null]])
    expect(ids((await call('media/index.get', LIMITED, { query: { folder: 'root', recursive: 'true' } })).result)).toEqual([...INSIDE].sort())
    expect(ids((await call('media/index.get', LIMITED, { query: { folder: 'folderaphotos', recursive: 'true' } })).result)).toEqual(['media2026', 'mediaphoto'])
    await expect(call('media/index.get', LIMITED, { query: { folder: 'folderclientb' } })).rejects.toMatchObject(FOLDER_404)
  })

  it('un média : trouvé dans le dossier, introuvable ailleurs (jamais « interdit »)', async () => {
    for (const mediaId of INSIDE) expect((await call('media/[mediaId]/index.get', LIMITED, { params: { mediaId } })).result).toMatchObject({ id: mediaId })
    for (const mediaId of OUTSIDE) await expect(call('media/[mediaId]/index.get', LIMITED, { params: { mediaId } })).rejects.toMatchObject(MEDIA_404)
  })

  it('toutes les routes d\'un média refusent un média hors du dossier, avant toute écriture', async () => {
    const paths = Object.entries(CLASSIFIED).filter(([route, kind]) => kind === 'media' && route.includes('[mediaId]')).map(([route]) => route.replace('projects/[projectId]/', ''))
    expect(paths.length).toBe(11)
    for (const path of paths) {
      for (const mediaId of OUTSIDE) await expect(call(path, LIMITED, { params: { mediaId, trackId: 't1' }, body: {} }), path).rejects.toMatchObject(MEDIA_404)
    }
  })

  it('lot de liens signés : MEDIA_NOT_FOUND pour les médias hors du dossier, les autres servis', async () => {
    const { result } = await call('signed-urls.post', LIMITED, { body: { items: [{ mediaId: 'mediaclientb' }, { mediaId: 'mediaphoto' }] } })
    const { items } = result as { items: { url?: string, error?: { code: string } }[] }
    expect(items[0]!.error?.code).toBe('MEDIA_NOT_FOUND')
    expect(items[1]!.url).toContain('/m/mediaphoto/')
  })

  it('dossiers : les descendants seulement, le dossier du jeton tenant lieu de racine', async () => {
    const { result } = await call('folders/index.get', LIMITED)
    expect((result as { items: { id: string, parentId: string | null }[] }).items.map(item => [item.id, item.parentId])).toEqual([['folderaphotos', null], ['foldera2026', 'folderaphotos']])
  })

  it('comptes par étiquette : restreints au dossier', async () => {
    const { listTagRecords } = await import('../server/lib/tags/service')
    await call('tags/index.get', LIMITED, { query: { withCounts: 'true' } })
    expect(vi.mocked(listTagRecords).mock.calls[0]![0].mediaWhere).toEqual({ AND: [{ folderId: { in: ['folderclienta', 'folderaphotos', 'foldera2026'] } }] })
    await call('tags/index.get', delegated(null), { query: { withCounts: 'true' } })
    expect(vi.mocked(listTagRecords).mock.calls[1]![0].mediaWhere).toBeNull()
  })

  it('dossier supprimé depuis l\'émission : plus aucun accès', async () => {
    mocks.folders = [folder('folderclientb', null)]
    expect(ids((await call('media/index.get', LIMITED)).result)).toEqual([])
    expect(ids((await call('folders/index.get', LIMITED)).result)).toEqual([])
    await expect(call('media/index.get', LIMITED, { query: { folder: 'root' } })).rejects.toMatchObject(FOLDER_404)
    await expect(call('media/[mediaId]/index.get', LIMITED, { params: { mediaId: 'mediaclienta' } })).rejects.toMatchObject(MEDIA_404)
  })

  it('sous-dossier déplacé hors du dossier : perdu aussitôt', async () => {
    mocks.folders = [folder('folderclienta', null), folder('folderaphotos', 'folderclientb'), folder('foldera2026', 'folderaphotos'), folder('folderclientb', null)]
    expect(ids((await call('media/index.get', LIMITED)).result)).toEqual(['mediaclienta'])
  })
})

// ─── Écritures ───────────────────────────────────────────────────────────────

describe('écriture avec un jeton limité à un dossier', () => {
  it('envoi : dans le dossier du jeton par défaut, dans un de ses sous-dossiers sur demande, jamais ailleurs', async () => {
    const { createMedia } = await import('../server/lib/media/service')
    const target = async (fields: Record<string, string>, upload: object | null = null) => {
      vi.mocked(createMedia).mockClear()
      const { result } = await call('media/index.post', delegated('folderclienta', upload), { fields })
      return [vi.mocked(createMedia).mock.calls[0]![2].folderId, (result as { folderId: string | null }).folderId]
    }
    expect(await target({})).toEqual(['folderclienta', null])
    expect(await target({ folderId: 'folderaphotos' })).toEqual(['folderaphotos', 'folderaphotos'])
    expect(await target({ folderId: 'folderaphotos' }, { folderId: 'foldera2026' })).toEqual(['foldera2026', 'foldera2026'])
    vi.mocked(createMedia).mockClear()
    await expect(call('media/index.post', LIMITED, { fields: { folderId: 'folderclientb' } })).rejects.toMatchObject(FOLDER_404)
    await expect(call('media/index.post', delegated('folderclienta', { folderId: 'folderclientb' }), {})).rejects.toMatchObject(FOLDER_404)
    expect(createMedia).not.toHaveBeenCalled()
  })

  it('rangement d\'un média : `folderId: null` le ramène dans le dossier du jeton, jamais à la racine du projet', async () => {
    const { updateMediaMetadata } = await import('../server/lib/media/service')
    const params = { mediaId: 'mediaphoto' }
    await call('media/[mediaId]/index.patch', LIMITED, { params, body: { folderId: null } })
    expect(vi.mocked(updateMediaMetadata).mock.calls[0]![1]).toEqual({ folderId: 'folderclienta' })
    await call('media/[mediaId]/index.patch', LIMITED, { params, body: { title: 'Plage' } })
    expect(vi.mocked(updateMediaMetadata).mock.calls[1]![1]).toEqual({ title: 'Plage' })
    await expect(call('media/[mediaId]/index.patch', LIMITED, { params, body: { folderId: 'folderclientb' } })).rejects.toMatchObject(FOLDER_404)
    await call('media/[mediaId]/index.patch', delegated(null), { params, body: { folderId: null } })
    expect(vi.mocked(updateMediaMetadata).mock.calls[2]![1]).toEqual({ folderId: null })
  })

  it('étiquettes en lot : les médias hors du dossier sont ignorés', async () => {
    const { bulkTagMedia } = await import('../server/lib/tags/service')
    await call('media/tags.post', LIMITED, { body: { ids: [...OUTSIDE, 'mediaphoto'], add: ['plage'] } })
    expect(vi.mocked(bulkTagMedia).mock.calls[0]![1]).toEqual(['mediaphoto'])
  })

  it('dossiers : création et déplacement dans la part du jeton ; son propre dossier est intouchable', async () => {
    const { createFolder, updateFolder, deleteFolder } = await import('../server/lib/folders/service')
    expect((await call('folders/index.post', LIMITED, { body: { name: 'Nouveau' } })).result).toMatchObject({ parentId: null })
    expect(vi.mocked(createFolder).mock.calls[0]![1]).toEqual({ name: 'Nouveau', parentId: 'folderclienta' })
    await expect(call('folders/index.post', LIMITED, { body: { name: 'Nouveau', parentId: 'folderclientb' } })).rejects.toMatchObject(FOLDER_404)

    expect((await call('folders/[folderId].patch', LIMITED, { params: { folderId: 'foldera2026' }, body: { parentId: null } })).result).toMatchObject({ parentId: null })
    expect(vi.mocked(updateFolder).mock.calls[0]![1]).toEqual({ parentId: 'folderclienta' })
    await expect(call('folders/[folderId].patch', LIMITED, { params: { folderId: 'folderaphotos' }, body: { parentId: 'folderclientb' } })).rejects.toMatchObject(FOLDER_404)

    for (const folderId of ['folderclienta', 'folderclientb']) {
      await expect(call('folders/[folderId].patch', LIMITED, { params: { folderId }, body: { name: 'Autre' } })).rejects.toMatchObject(FOLDER_404)
      await expect(call('folders/[folderId].delete', LIMITED, { params: { folderId } })).rejects.toMatchObject(FOLDER_404)
    }
    expect(updateFolder).toHaveBeenCalledTimes(1)
    expect(deleteFolder).not.toHaveBeenCalled()
  })
})

// ─── ETag, émission ──────────────────────────────────────────────────────────

describe('réponses et émission', () => {
  it('ETag d\'un média de la racine du jeton distinct de celui d\'un jeton sans limite (`folderId` y diffère)', async () => {
    const etag = async (principal: ApiPrincipal, mediaId: string) => (await call('media/[mediaId]/index.get', principal, { params: { mediaId } })).response.ETag
    expect(await etag(LIMITED, 'mediaclienta')).not.toBe(await etag(delegated(null), 'mediaclienta'))
    expect(await etag(LIMITED, 'mediaphoto')).toBe(await etag(delegated(null), 'mediaphoto'))
  })

  it('demande de jeton : `folderId` facultatif, identifiant valide', () => {
    expect(apiDelegatedTokenBodySchema.parse({ scopes: ['media:read'], folderId: 'cmfolder0001' })).toMatchObject({ folderId: 'cmfolder0001' })
    for (const folderId of ['../x', '', null]) expect(apiDelegatedTokenBodySchema.safeParse({ scopes: ['media:read'], folderId }).success).toBe(false)
  })

  it('fichier privé à la diffusion : 403 hors du dossier', async () => {
    const { isReachable, principalReach } = await import('../server/lib/access/reach')
    const reach = await principalReach(LIMITED)
    expect(MEDIA.filter(item => isReachable(reach, item.folderId)).map(item => item.id)).toEqual(INSIDE)
    expect(await principalReach(delegated(null))).toBeNull()
    expect(await principalReach({ delegated: null })).toBeNull()
  })
})
