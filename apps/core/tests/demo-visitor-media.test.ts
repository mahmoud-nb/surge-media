import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiMediaListQuerySchema } from '../shared/schemas/api'

/**
 * Médias des visiteurs de la démo (DM8, .claude/architecture-demo.md § 7) : une seule règle décide du 404 de la
 * diffusion (`/m/`) et de ce que listent les routes de l'API v1 (médias, comptes des étiquettes). En démo sans
 * session, seul le contenu de référence ; hors démo ou avec une session, rien ne change.
 */

vi.mock('../server/lib/storage', () => ({ useMediaStorage: async () => ({}) }))
vi.mock('../server/lib/media/cache', () => ({ mediaChanged: vi.fn() }))
vi.mock('../server/lib/cache/revisions', () => ({ bumpRevision: vi.fn(), bumpGlobalTagsRevision: vi.fn() }))

const REFERENCE_AT = Date.parse('2026-12-11T10:00:00Z')
const SESSION_COOKIE = 'surge-media-session'

interface FakeEvent {
  cookies: Record<string, string>
  headers: Record<string, string>
  context: Record<string, unknown>
}

function event(cookies: Record<string, string> = {}, headers: Record<string, string> = {}): FakeEvent {
  return { cookies, headers, context: {} }
}

let getUserSession: ReturnType<typeof vi.fn>
let findSetting: ReturnType<typeof vi.fn>

/** Globales de Nuxt et de h3 lues par server/utils/demo.ts ; module rechargé (état mis en cache par processus). */
async function loadDemo(options: { demo: boolean, validSession?: boolean }) {
  vi.resetModules()
  getUserSession = vi.fn(async () => ({ secure: { token: 'jeton' } }))
  findSetting = vi.fn(async () => ({ value: String(REFERENCE_AT) }))
  vi.stubGlobal('useRuntimeConfig', () => ({ demo: { mode: options.demo }, session: { name: SESSION_COOKIE } }))
  vi.stubGlobal('usePrisma', async () => ({ setting: { findUnique: findSetting } }))
  vi.stubGlobal('getCookie', (e: FakeEvent, name: string) => e.cookies[name])
  vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) => e.headers[name])
  vi.stubGlobal('getUserSession', getUserSession)
  vi.stubGlobal('resolveSession', async () => (options.validSession ? { id: 'u1', isActive: true } : null))
  return await import('../server/utils/demo')
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Le filtre de liste retiendrait-il un média créé à cette date ? */
function listed(where: { createdAt?: { lte: Date } } | null, createdAt: Date): boolean {
  return !where?.createdAt || createdAt.getTime() <= where.createdAt.lte.getTime()
}

const DATES = [-60_000, -1, 0, 1, 60_000].map(offset => new Date(REFERENCE_AT + offset))

describe('règle DM8 : diffusion et listes', () => {
  it('hors démo : aucun filtre, aucun média de visiteur, ni session ni base lues', async () => {
    const demo = await loadDemo({ demo: false })
    expect(await demo.demoVisibleMediaWhere(event() as never)).toBeNull()
    expect(await demo.demoHidesVisitorMedia(event() as never)).toBe(false)
    for (const createdAt of DATES) expect(await demo.isDemoVisitorMedia(createdAt)).toBe(false)
    expect(getUserSession).not.toHaveBeenCalled()
    expect(findSetting).not.toHaveBeenCalled()
  })

  it('démo sans session : contenu de référence seulement, sans lire ni créer de session (pas de cookie posé)', async () => {
    const demo = await loadDemo({ demo: true })
    expect(await demo.demoVisibleMediaWhere(event() as never)).toEqual({ createdAt: { lte: new Date(REFERENCE_AT) } })
    expect(getUserSession).not.toHaveBeenCalled()
  })

  it('démo avec une session valide (cookie ou en-tête de session) : aucun filtre', async () => {
    const demo = await loadDemo({ demo: true, validSession: true })
    expect(await demo.demoVisibleMediaWhere(event({ [SESSION_COOKIE]: 'scellé' }) as never)).toBeNull()
    expect(await demo.demoVisibleMediaWhere(event({}, { [`x-${SESSION_COOKIE}-session`]: 'scellé' }) as never)).toBeNull()
    expect(getUserSession).toHaveBeenCalled()
  })

  it('démo avec une session expirée ou inconnue : filtrée comme sans session', async () => {
    const demo = await loadDemo({ demo: true, validSession: false })
    expect(await demo.demoVisibleMediaWhere(event({ [SESSION_COOKIE]: 'scellé' }) as never)).toEqual({ createdAt: { lte: new Date(REFERENCE_AT) } })
  })

  it('média de visiteur : créé après la référence, à la milliseconde', async () => {
    const demo = await loadDemo({ demo: true })
    expect(await Promise.all(DATES.map(createdAt => demo.isDemoVisitorMedia(createdAt)))).toEqual([false, false, false, true, true])
  })

  for (const validSession of [false, true]) {
    it(`listé ⇔ servi par /m/ (démo, ${validSession ? 'avec' : 'sans'} session)`, async () => {
      const demo = await loadDemo({ demo: true, validSession })
      const request = event(validSession ? { [SESSION_COOKIE]: 'scellé' } : {})
      const where = await demo.demoVisibleMediaWhere(request as never)
      for (const createdAt of DATES) {
        // Décision du 404 de la diffusion (server/routes/m/[...path].ts, `demoVisitorGuard`).
        const refused = await demo.isDemoVisitorMedia(createdAt) && await demo.demoHidesVisitorMedia(request as never)
        expect(listed(where, createdAt), createdAt.toISOString()).toBe(!refused)
      }
    })
  }
})

/** Accès à tout le projet (`requireApiProject`). */
const ACCESS = { project: { id: 'p1' }, publicOnly: false, reach: null }

describe('listes de l\'API v1', () => {
  it('listApiMedia : filtre de la démo ajouté à la page et au total', async () => {
    const findMany = vi.fn(async () => [])
    const count = vi.fn(async () => 0)
    vi.stubGlobal('usePrisma', async () => ({ media: { findMany, count } }))
    const { listApiMedia } = await import('../server/lib/api/queries')
    const demoWhere = { createdAt: { lte: new Date(REFERENCE_AT) } }
    await listApiMedia({ ...ACCESS, publicOnly: true }, apiMediaListQuerySchema.parse({ withTotal: 'true' }), null, demoWhere)
    const expected = JSON.stringify({ AND: [demoWhere] }).slice(1, -1)
    expect(JSON.stringify(findMany.mock.calls[0]![0])).toContain(expected)
    expect(JSON.stringify(count.mock.calls[0]![0])).toContain(expected)
  })

  it('listApiMedia : sélection par `ids` filtrée de même', async () => {
    const findMany = vi.fn(async () => [])
    vi.stubGlobal('usePrisma', async () => ({ media: { findMany, count: vi.fn() } }))
    const { listApiMedia } = await import('../server/lib/api/queries')
    const demoWhere = { createdAt: { lte: new Date(REFERENCE_AT) } }
    await listApiMedia({ ...ACCESS, publicOnly: true }, apiMediaListQuerySchema.parse({ ids: 'media0001,media0002' }), null, demoWhere)
    expect(findMany.mock.calls[0]![0]).toMatchObject({ where: { projectId: 'p1', deletedAt: null, AND: [demoWhere] } })
  })

  it('listApiMedia sans filtre de la démo : requête inchangée', async () => {
    const findMany = vi.fn(async () => [])
    vi.stubGlobal('usePrisma', async () => ({ media: { findMany, count: vi.fn() } }))
    const { listApiMedia } = await import('../server/lib/api/queries')
    await listApiMedia(ACCESS, apiMediaListQuerySchema.parse({ ids: 'media0001' }))
    expect(findMany.mock.calls[0]![0]).toMatchObject({ where: { projectId: 'p1', deletedAt: null, id: { in: ['media0001'] } } })
    expect(findMany.mock.calls[0]![0]).not.toHaveProperty('where.AND')
  })

  it('comptes des étiquettes : restreints en démo sans session, inchangés sinon', async () => {
    const groupBy = vi.fn(async () => [{ tagId: 't1', _count: { _all: 2 } }])
    const tags = [{ id: 't1', name: 'Plage', slug: 'plage', projectId: 'p1', visibility: 'PUBLIC' }]
    vi.stubGlobal('usePrisma', async () => ({ tag: { findMany: async () => tags }, mediaTag: { groupBy } }))
    const { listTagRecords } = await import('../server/lib/tags/service')
    const viewer = { role: 'VIEWER' } as never
    const demoWhere = { createdAt: { lte: new Date(REFERENCE_AT) } }

    const restricted = await listTagRecords({ projectId: 'p1', viewer, counts: 'project', mediaWhere: demoWhere })
    expect(restricted.counts?.get('t1')).toBe(2)
    expect(groupBy.mock.calls[0]![0]).toMatchObject({ where: { media: { deletedAt: null, projectId: 'p1', AND: [demoWhere] } } })

    await listTagRecords({ projectId: 'p1', viewer, counts: 'project' })
    expect(groupBy.mock.calls[1]![0]).toMatchObject({ where: { media: { deletedAt: null, projectId: 'p1' } } })
    expect(groupBy.mock.calls[1]![0]).not.toHaveProperty('where.media.AND')
  })
})
