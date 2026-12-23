import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOLDER_MAX_DEPTH as CORE_MAX_DEPTH } from '../../../apps/core/shared/utils/folders'
import { buildFolderTree, flattenFolders, FOLDER_MAX_DEPTH, folderDescendants, folderMoveTargets, folderPath, folderPathLabel } from '../src/browse/folders'
import { createMediaList, type MediaListState, mergeMediaFilters } from '../src/browse/media-list'
import { createMediaSelection, type MediaSelectionState } from '../src/browse/selection'
import { createSurgeClient } from '../src/client'
import { delegatedCredential } from '../src/credentials'
import { SurgeApiError } from '../src/errors'
import type { Folder, Media, MediaList, MediaListQuery } from '../src/types'
import { delegatedToken, imageMedia, videoMedia } from './fixtures'

/**
 * Parcours des médias sans framework (.claude/architecture-browse.md § 6) : dossiers, écritures JSON, liste
 * paginée, sélection ordonnée, médias tenus à jour. Horloge simulée.
 */

const NOW = Date.parse('2026-12-23T10:00:00Z')

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const media = (id: string, changes: Partial<Media> = {}): Media => ({ ...imageMedia, id, ...changes })
const many = (from: number, count: number) => Array.from({ length: count }, (_, index) => media(`m${from + index}`))
const page = (items: Media[], nextCursor: string | null = null, total?: number): MediaList => ({ items, nextCursor, ...(total === undefined ? {} : { total }) })
const failure = (status: number, code: string, retryAfter: number | null = null) => new SurgeApiError({ status, code, retryAfter })
const ids = (items: readonly { id: string }[]) => items.map(item => item.id)

/** `media.list` et `media.getMany` simulés ; chaque demande de liste se résout à la main. */
function fakeClient(known: () => Media[] = () => []) {
  const requests: { query: MediaListQuery, signal: AbortSignal, resolve: (list: MediaList) => void, reject: (error: unknown) => void }[] = []
  const list = vi.fn((query: MediaListQuery = {}, options: { signal?: AbortSignal } = {}) =>
    new Promise<MediaList>((resolve, reject) => {
      requests.push({ query, signal: options.signal!, resolve, reject })
    }))
  const getMany = vi.fn(async (wanted: readonly string[], _options?: { signal?: AbortSignal }) => known().filter(item => wanted.includes(item.id)))
  return { client: { media: { list, getMany } }, requests, list, getMany }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

// ─── Client ──────────────────────────────────────────────────────────────────

describe('client : dossiers, genres, jeton limité', () => {
  function connect(responses: Response[]) {
    const calls: { method: string, url: string, body: unknown, headers: Record<string, string> }[] = []
    const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ method: init.method!, url: String(input).replace('https://media.example.com/api/v1/projects/cmproject01', ''), body: init.body ? JSON.parse(init.body as string) : undefined, headers: init.headers as Record<string, string> })
      return responses.shift()!
    }) as unknown as typeof globalThis.fetch
    const getToken = vi.fn(() => delegatedToken({ exp: Math.floor(NOW / 1000) + 900 }))
    return { client: createSurgeClient({ baseUrl: 'https://media.example.com', projectId: 'cmproject01', getToken, fetch }), calls, getToken }
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const folder = { id: 'f1', parentId: null, name: 'Produits', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }

  it('lit, crée, déplace et supprime des dossiers', async () => {
    const { client, calls } = connect([json({ items: [folder] }), json(folder, 201), json(folder), new Response(null, { status: 204 }), new Response(null, { status: 204 })])
    expect(await client.folders.list()).toEqual([folder])
    expect(await client.folders.create({ name: 'Produits', parentId: null })).toEqual(folder)
    await client.folders.update('f1', { parentId: 'f2' })
    expect(await client.folders.remove('f1')).toBeUndefined()
    await client.folders.remove('f1', { moveContentToParent: true })
    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['GET', '/folders', undefined],
      ['POST', '/folders', { name: 'Produits', parentId: null }],
      ['PATCH', '/folders/f1', { parentId: 'f2' }],
      ['DELETE', '/folders/f1', undefined],
      ['DELETE', '/folders/f1?content=parent', undefined],
    ])
    expect(calls[1]!.headers).toMatchObject({ 'Content-Type': 'application/json', 'Authorization': expect.stringMatching(/^Bearer sm_dt_/) })
    expect(calls[3]!.headers).not.toHaveProperty('Content-Type')
  })

  it('écriture : refaite une fois après TOKEN_EXPIRED, jamais après une autre erreur', async () => {
    const problem = (status: number, code: string) => new Response(JSON.stringify({ status, code }), { status, headers: { 'content-type': 'application/problem+json' } })
    const { client, calls, getToken } = connect([problem(401, 'TOKEN_EXPIRED'), json(folder, 201), problem(503, 'SERVER_BUSY'), problem(409, 'FOLDER_NAME_TAKEN')])
    await client.folders.create({ name: 'Produits' })
    expect(getToken).toHaveBeenCalledTimes(2)
    await expect(client.folders.create({ name: 'Produits' })).rejects.toMatchObject({ code: 'SERVER_BUSY' })
    await expect(client.folders.create({ name: 'Produits' })).rejects.toMatchObject({ code: 'FOLDER_NAME_TAKEN' })
    expect(calls).toHaveLength(4)
  })

  it('plusieurs genres en liste ; un seul, comme avant (cores plus anciens)', async () => {
    const { client, calls } = connect([json(page([])), json(page([])), json(page([])), json(page([]))])
    for (const kind of [['image', 'video'], ['image'], 'audio', []] as const) await client.media.list({ kind })
    expect(calls.map(call => call.url)).toEqual(['/media?kind=image%2Cvideo', '/media?kind=image', '/media?kind=audio', '/media'])
  })

  it('le cache des réponses distingue les dossiers des jetons', async () => {
    const identity = async (folder?: string) => {
      const credential = delegatedCredential(() => delegatedToken({ exp: Math.floor(NOW / 1000) + 900, folder }))
      await credential.authorization()
      return credential.identity()
    }
    expect(new Set([await identity(), await identity('client-a'), await identity('client-b')]).size).toBe(3)
  })
})

// ─── Dossiers ────────────────────────────────────────────────────────────────

describe('arbre des dossiers', () => {
  const folder = (id: string, parentId: string | null, name = id): Folder => ({ id, parentId, name, createdAt: '', updatedAt: '' })
  const tree = buildFolderTree([folder('b', null), folder('a', null), folder('a2', 'a', 'Zèbre'), folder('a1', 'a', 'Âne'), folder('a11', 'a1'), folder('orphan', 'gone', 'c')])

  it('ordre d\'affichage, niveaux, parent absent rattaché à la racine', () => {
    expect(flattenFolders(tree).map(row => [row.folder.id, row.depth])).toEqual([['a', 1], ['a1', 2], ['a11', 3], ['a2', 2], ['b', 1], ['orphan', 1]])
  })

  it('chemin et descendants ; dossier inconnu ou racine : vide', () => {
    expect(ids(folderPath(tree, 'a11'))).toEqual(['a', 'a1', 'a11'])
    expect(folderPathLabel(tree, 'a11')).toBe('a / Âne / a11')
    expect(folderPath(tree, null)).toEqual([])
    expect(folderPath(tree, 'gone')).toEqual([])
    expect([...folderDescendants(tree, 'a')].sort()).toEqual(['a', 'a1', 'a11', 'a2'])
  })

  it('déplacements : ni dans lui-même, ni dans un descendant, ni là où il est déjà', () => {
    const targets = (id: string) => folderMoveTargets(tree, id).map(target => target?.id ?? null)
    expect(targets('a1')).toEqual([null, 'a2', 'b', 'orphan'])
    expect(targets('a')).toEqual(['b', 'orphan'])
    expect(targets('gone')).toEqual([])
  })

  it('déplacements : même profondeur maximale que le serveur', () => {
    expect(FOLDER_MAX_DEPTH).toBe(CORE_MAX_DEPTH)
    const chain = Array.from({ length: 7 }, (_, index) => folder(`d${index + 1}`, index === 0 ? null : `d${index}`))
    const deep = buildFolderTree([...chain, folder('x', null), folder('x1', 'x'), folder('leaf', null)])
    expect(folderMoveTargets(deep, 'x').map(target => target?.id)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'leaf'])
    expect(folderMoveTargets(deep, 'leaf').map(target => target?.id)).toContain('d7')
  })

  it('parents en boucle : le parcours se termine', () => {
    const loop = buildFolderTree([folder('x', 'y'), folder('y', 'x')])
    expect(folderPath(loop, 'x')).toHaveLength(2)
    expect(folderDescendants(loop, 'x').size).toBe(2)
    expect(flattenFolders(loop)).toEqual([])
  })
})

// ─── Filtres ─────────────────────────────────────────────────────────────────

describe('filtres imposés et filtres de l\'utilisateur', () => {
  it('sans filtre imposé : ceux de l\'utilisateur, valeurs vides retirées', () => {
    expect(mergeMediaFilters({}, { q: '  plage ', kind: 'image', sort: 'name' })).toEqual({ q: 'plage', kind: ['image'], sort: 'name' })
    expect(mergeMediaFilters({}, { q: ' ', kind: [], tags: [] })).toEqual({})
  })

  it('genres et étiquettes : restreints, jamais élargis', () => {
    expect(mergeMediaFilters({ kind: ['image', 'video'] }, { kind: 'video' }).kind).toEqual(['video'])
    expect(mergeMediaFilters({ kind: 'image' }, { kind: ['video', 'audio'] }).kind).toEqual(['image'])
    expect(mergeMediaFilters({ tags: ['produit'] }, { tags: ['ete', 'produit'] })).toEqual({ tags: ['produit', 'ete'], tagMatch: 'all' })
    expect(mergeMediaFilters({ tags: ['a', 'b'], tagMatch: 'all' }, { tags: ['c'] })).toEqual({ tags: ['a', 'b', 'c'], tagMatch: 'all' })
    expect(mergeMediaFilters({ tags: ['a', 'b'] }, { tags: ['b', 'c'] })).toEqual({ tags: ['b'], tagMatch: 'any' })
    expect(mergeMediaFilters({ tags: ['a', 'b'] }, { tags: ['c'] })).toEqual({ tags: ['a', 'b'], tagMatch: 'any' })
    expect(mergeMediaFilters({ tags: ['a'] }, { untagged: true })).toEqual({ tags: ['a'], tagMatch: 'all' })
    expect(mergeMediaFilters({ untagged: true }, { tags: ['a'] })).toEqual({ untagged: true })
    expect(mergeMediaFilters({}, { tags: ['a', 'b'], tagMatch: 'all' })).toEqual({ tags: ['a', 'b'], tagMatch: 'all' })
  })

  it('visibilité et texte imposés l\'emportent ; le dossier et le tri suivent l\'utilisateur', () => {
    expect(mergeMediaFilters({ visibility: 'public', q: 'logo', folder: 'f1', sort: 'name' }, { visibility: 'private', q: 'x', folder: 'f2', sort: 'oldest' }))
      .toEqual({ visibility: 'public', q: 'logo', folder: 'f2', sort: 'oldest' })
  })
})

// ─── Liste ───────────────────────────────────────────────────────────────────

describe('liste paginée', () => {
  it('première page, page suivante sans doublon, fin de la liste ; total demandé une seule fois', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client, query: { folder: 'root' }, pageSize: 2 })
    expect(list.state).toMatchObject({ status: 'idle', items: [], total: null, hasMore: false })
    const loading = list.load()
    expect(list.state.status).toBe('loading')
    expect(requests[0]!.query).toEqual({ folder: 'root', limit: 2, withTotal: true })
    requests[0]!.resolve(page(many(1, 2), 'c1', 3))
    await loading
    expect(list.state).toMatchObject({ status: 'ready', total: 3, hasMore: true })

    const more = list.loadMore()
    expect(list.state.status).toBe('loading-more')
    void list.loadMore()
    expect(requests).toHaveLength(2)
    expect(requests[1]!.query).toEqual({ folder: 'root', limit: 2, cursor: 'c1' })
    requests[1]!.resolve(page([media('m2'), media('m3')]))
    await more
    expect(ids(list.state.items)).toEqual(['m1', 'm2', 'm3'])
    expect(list.state).toMatchObject({ status: 'ready', total: 3, hasMore: false })
    await list.loadMore()
    expect(requests).toHaveLength(2)
  })

  it('états immuables, publiés à chaque changement', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client })
    const states: MediaListState[] = []
    const stop = list.subscribe(state => states.push(state))
    void list.load()
    requests[0]!.resolve(page(many(1, 1), null, 1))
    await flush()
    expect(states.map(state => state.status)).toEqual(['loading', 'ready'])
    expect(states[0]!.items).toEqual([])
    stop()
    void list.load()
    expect(states).toHaveLength(2)
  })

  it('recherche : une seule demande, 300 ms après la dernière frappe ; les médias affichés restent', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client })
    void list.load()
    requests[0]!.resolve(page(many(1, 2), 'c1', 9))
    await flush()
    for (const q of ['p', 'pl', 'plage']) {
      list.setFilters({ q })
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(requests).toHaveLength(1)
    expect(list.state).toMatchObject({ status: 'loading', filters: { q: 'plage' } })
    expect(list.state.items).toHaveLength(2)
    // La page suivante de l'ancienne recherche ne se mélange pas à la nouvelle.
    await list.loadMore()
    expect(requests).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(requests[1]!.query).toMatchObject({ q: 'plage', withTotal: true })
    requests[1]!.resolve(page([media('m7')], null, 1))
    await flush()
    expect(ids(list.state.items)).toEqual(['m7'])
  })

  it('champ vidé ou autre filtre : demande immédiate ; filtre identique : aucune', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client, filters: { q: 'plage' } })
    list.setFilters({ q: '' })
    list.setFilters({ kind: ['image', 'video'] })
    expect(requests.map(request => request.query.kind)).toEqual([undefined, ['image', 'video']])
    list.setFilters({ kind: ['image', 'video'] })
    expect(requests).toHaveLength(2)
    list.setFilters({ kind: undefined, q: 'x' })
    expect(requests[2]!.query).toMatchObject({ q: 'x' })
    list.resetFilters()
    expect(requests[3]!.query).toEqual({ limit: 24, withTotal: true })
  })

  it('première lettre d\'une recherche : attend aussi quand elle change le dossier où chercher', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client, filters: { folder: 'root' } })
    list.setFilters({ q: 'p', folder: undefined, recursive: true })
    expect(requests).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.query).toMatchObject({ q: 'p', recursive: true })
  })

  it('réponse en retard d\'une demande annulée : ignorée, même en erreur', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client })
    void list.load()
    list.setFilters({ kind: 'video' })
    expect(requests[0]!.signal.aborted).toBe(true)
    requests[1]!.resolve(page([media('new')]))
    await flush()
    requests[0]!.resolve(page([media('old')]))
    await flush()
    expect(ids(list.state.items)).toEqual(['new'])
    void list.load()
    void list.load()
    requests[2]!.reject(new Error('AbortError'))
    await flush()
    expect(list.state.status).toBe('loading')
  })

  it('erreur : médias conservés, `retry` refait la demande qui a échoué', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client })
    void list.load()
    requests[0]!.reject(new TypeError('cassé'))
    await flush()
    expect(list.state).toMatchObject({ status: 'error', error: { code: 'UNKNOWN' } })
    void list.retry()
    expect(requests[1]!.query).toMatchObject({ withTotal: true })
    requests[1]!.resolve(page(many(1, 1), 'c1', 2))
    await flush()
    void list.loadMore()
    requests[2]!.reject(failure(503, 'SERVER_BUSY'))
    await flush()
    expect(list.state).toMatchObject({ status: 'error', error: { code: 'SERVER_BUSY' }, total: 2 })
    expect(list.state.items).toHaveLength(1)
    void list.retry()
    expect(requests[3]!.query).toMatchObject({ cursor: 'c1' })
    expect(list.state.error).toBeNull()
  })

  it('ajout en tête, remplacement, retrait : total suivi, sans relire', async () => {
    const { client, requests, list: read } = fakeClient()
    const list = createMediaList({ client })
    void list.load()
    requests[0]!.resolve(page(many(1, 2), 'c1', 5))
    await flush()
    list.prepend(media('m0'))
    list.prepend(media('m2'))
    list.update(media('m1', { title: 'Nouveau' }))
    list.update(media('absent'))
    list.remove('m0')
    list.remove('absent')
    expect(ids(list.state.items)).toEqual(['m2', 'm1'])
    expect(list.state.items[1]!.title).toBe('Nouveau')
    expect(list.state.total).toBe(5)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('après `destroy`, plus aucune demande ni publication', async () => {
    const { client, requests } = fakeClient()
    const list = createMediaList({ client })
    const listener = vi.fn()
    list.subscribe(listener)
    list.setFilters({ q: 'plage' })
    list.destroy()
    await vi.advanceTimersByTimeAsync(1000)
    await list.load()
    expect(requests).toHaveLength(0)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

// ─── Médias tenus à jour ─────────────────────────────────────────────────────

describe('médias tenus à jour', () => {
  const processing = (id: string, progress: number): Media => ({ ...videoMedia, id, urlExpiresAt: null, processing: { ...videoMedia.processing!, status: 'processing', progress } as Media['processing'] })
  const expiring = (id: string, minutes: number, url = 'a'): Media => media(id, { visibility: 'private', url, urlExpiresAt: new Date(NOW + minutes * 60_000).toISOString() })

  async function shown(items: Media[], known: () => Media[]) {
    const fake = fakeClient(known)
    const list = createMediaList({ client: fake.client })
    list.subscribe(() => {})
    void list.load()
    fake.requests[0]!.resolve(page(items, null, items.length))
    await flush()
    return { list, getMany: fake.getMany }
  }

  it('adresses signées : relues ensemble 2 minutes avant leur fin, sans les médias publics', async () => {
    const { list, getMany } = await shown([expiring('p1', 60), media('public'), expiring('p2', 60.5), expiring('p3', 90)], () => [expiring('p1', 120, 'b'), expiring('p2', 120, 'b')])
    await vi.advanceTimersByTimeAsync(58 * 60_000 - 1)
    expect(getMany).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(getMany.mock.calls.map(call => call[0])).toEqual([['p1', 'p2']])
    expect(list.state.items.map(item => item.url)).toEqual(['b', imageMedia.url, 'b', 'a'])
  })

  it('préparations : une demande pour toutes, toutes les 5 s, jusqu\'à la fin ; rien de publié sans changement', async () => {
    let known = [processing('v1', 10), processing('v2', 10)]
    const { list, getMany } = await shown(known, () => known.map(item => ({ ...item })))
    const listener = vi.fn()
    list.subscribe(listener)
    await vi.advanceTimersByTimeAsync(5000)
    expect(getMany.mock.calls.map(call => call[0])).toEqual([['v1', 'v2']])
    expect(listener).not.toHaveBeenCalled()
    known = [processing('v1', 50), { ...videoMedia, id: 'v2', urlExpiresAt: null, processing: null }]
    await vi.advanceTimersByTimeAsync(5000)
    expect(listener).toHaveBeenCalledTimes(1)
    known = [{ ...videoMedia, id: 'v1', urlExpiresAt: null, processing: null }]
    await vi.advanceTimersByTimeAsync(5000)
    expect(getMany.mock.calls.at(-1)![0]).toEqual(['v1'])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(getMany).toHaveBeenCalledTimes(3)
  })

  it('média supprimé entre-temps : retiré, total compris', async () => {
    const { list } = await shown([processing('v1', 10), media('m1')], () => [])
    await vi.advanceTimersByTimeAsync(5000)
    expect(ids(list.state.items)).toEqual(['m1'])
    expect(list.state.total).toBe(1)
  })

  it('erreur passagère : essais espacés ; accès refusé : arrêt', async () => {
    const { getMany } = await shown([processing('v1', 10)], () => [processing('v1', 10)])
    getMany.mockRejectedValueOnce(failure(503, 'SERVER_BUSY')).mockRejectedValueOnce(failure(429, 'RATE_LIMITED', 45))
    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(getMany).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(44_000)
    expect(getMany).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(getMany).toHaveBeenCalledTimes(3)
    getMany.mockRejectedValueOnce(failure(403, 'INSUFFICIENT_SCOPE'))
    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(getMany).toHaveBeenCalledTimes(4)
  })

  it('onglet masqué : rien ne part avant son retour ; sans abonné, aucun suivi', async () => {
    const page = Object.assign(new EventTarget(), { hidden: true })
    vi.stubGlobal('document', page)
    const { list, getMany } = await shown([processing('v1', 10)], () => [processing('v1', 20)])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getMany).not.toHaveBeenCalled()
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(getMany).toHaveBeenCalledTimes(1)
    expect(list.state.items[0]!.processing!.progress).toBe(20)

    const alone = fakeClient(() => [processing('v1', 20)])
    const unseen = createMediaList({ client: alone.client })
    void unseen.load()
    alone.requests[0]!.resolve({ items: [processing('v1', 10)], nextCursor: null })
    await flush()
    const stop = unseen.subscribe(() => {})
    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(alone.getMany).not.toHaveBeenCalled()
  })
})

// ─── Sélection ───────────────────────────────────────────────────────────────

describe('sélection', () => {
  function choose(options: { multiple?: boolean, max?: number, ids?: string[] }, known: () => Media[] = () => []) {
    const fake = fakeClient(known)
    const selection = createMediaSelection({ client: fake.client, ...options })
    const states: MediaSelectionState[] = []
    const stop = selection.subscribe(state => states.push(state))
    return { selection, states, stop, getMany: fake.getMany }
  }
  const status = (state: MediaSelectionState) => state.entries.map(entry => [entry.id, entry.status])

  it('choix simple : le nouveau remplace l\'ancien, un second clic le retire', () => {
    const { selection, getMany } = choose({})
    expect(selection.toggle(media('m1'))).toEqual({ accepted: true })
    selection.toggle(media('m2'))
    expect(selection.state).toMatchObject({ ids: ['m2'], full: false })
    selection.toggle(media('m2'))
    expect(selection.state.ids).toEqual([])
    expect(getMany).not.toHaveBeenCalled()
  })

  it('choix multiple : ordre gardé et modifiable, `max` refusé avec son motif', () => {
    const { selection, states } = choose({ multiple: true, max: 3 })
    for (const id of ['m1', 'm2', 'm3']) selection.toggle(media(id))
    expect(selection.state.full).toBe(true)
    expect(selection.toggle(media('m4'))).toEqual({ accepted: false, reason: 'max' })
    expect(selection.add(media('m1'))).toEqual({ accepted: true })
    expect(states).toHaveLength(3)
    expect(selection.move('m3', -1)).toBe(true)
    expect(selection.move('m1', -1)).toBe(false)
    expect(selection.move('m2', 1)).toBe(false)
    expect(selection.move('absent', 1)).toBe(false)
    expect(selection.state.ids).toEqual(['m1', 'm3', 'm2'])
    selection.remove('m1')
    expect(selection.state).toMatchObject({ ids: ['m3', 'm2'], full: false })
    selection.clear()
    expect(selection.state.entries).toEqual([])
  })

  it('valeur donnée avec ses médias : rien à relire, doublons retirés', () => {
    const { selection, getMany } = choose({ multiple: true })
    selection.set([media('m2'), media('m1'), 'm2'])
    expect(status(selection.state)).toEqual([['m2', 'ready'], ['m1', 'ready']])
    selection.set(['m1', 'm2'])
    expect(status(selection.state)).toEqual([['m1', 'ready'], ['m2', 'ready']])
    expect(getMany).not.toHaveBeenCalled()
  })

  it('valeur de l\'application : médias relus en une demande, introuvable gardé et signalé', async () => {
    const { selection, getMany } = choose({ multiple: true, max: 2, ids: ['m1', 'gone', 'm2', 'm1'] }, () => [media('m2'), media('m1')])
    expect(status(selection.state)).toEqual([['m1', 'loading'], ['gone', 'loading'], ['m2', 'loading']])
    await flush()
    expect(getMany.mock.calls.map(call => call[0])).toEqual([['m1', 'gone', 'm2']])
    expect(status(selection.state)).toEqual([['m1', 'ready'], ['gone', 'missing'], ['m2', 'ready']])
    expect(selection.state).toMatchObject({ ids: ['m1', 'gone', 'm2'], full: true })
    // Même valeur redonnée par l'application (v-model) : rien ne repart.
    selection.set(['m1', 'gone', 'm2'])
    selection.set(['m2', 'gone', 'm1'])
    await flush()
    expect(status(selection.state)).toEqual([['m2', 'ready'], ['gone', 'missing'], ['m1', 'ready']])
    expect(getMany).toHaveBeenCalledTimes(1)
  })

  it('erreur réseau : identifiants gardés, relus par `retry`', async () => {
    const { selection, getMany } = choose({ multiple: true }, () => [media('m1')])
    getMany.mockRejectedValueOnce(failure(0, 'NETWORK_ERROR'))
    selection.set(['m1'])
    await flush()
    expect(selection.state.entries[0]).toMatchObject({ id: 'm1', status: 'error', error: { code: 'NETWORK_ERROR' } })
    selection.retry()
    await flush()
    expect(status(selection.state)).toEqual([['m1', 'ready']])
  })

  it('identifiant ajouté ou retiré pendant une lecture', async () => {
    const { selection, getMany } = choose({ multiple: true }, () => [media('m1'), media('m2')])
    selection.add('m1')
    selection.add('m2')
    selection.remove('m1')
    await flush()
    expect(getMany.mock.calls.map(call => call[0])).toEqual([['m1'], ['m2']])
    expect(status(selection.state)).toEqual([['m2', 'ready']])
  })

  it('adresse signée d\'un média choisi : relue avant sa fin ; disparu entre-temps, il est gardé et signalé', async () => {
    let known = [media('p1', { urlExpiresAt: new Date(NOW + 60 * 60_000).toISOString() })]
    const { selection, getMany } = choose({ ids: ['p1'] }, () => known)
    await flush()
    known = []
    await vi.advanceTimersByTimeAsync(58 * 60_000)
    expect(getMany).toHaveBeenCalledTimes(2)
    expect(status(selection.state)).toEqual([['p1', 'missing']])
  })

  it('sans abonné (rendu serveur) ou après `destroy` : aucune lecture', async () => {
    const fake = fakeClient()
    const selection = createMediaSelection({ client: fake.client, ids: ['m1'] })
    selection.set(['m2'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.getMany).not.toHaveBeenCalled()
    selection.subscribe(() => {})
    selection.destroy()
    selection.set(['m3'])
    await flush()
    expect(selection.state.ids).toEqual(['m2'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
