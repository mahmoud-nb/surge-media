import { describe, expect, it, vi } from 'vitest'
import { createFolderList, type FolderListState } from '../src/browse/folder-list'
import { folderPathLabel } from '../src/browse/folders'
import { delegatedCredential, NO_CREDENTIAL, publishableCredential } from '../src/credentials'
import { SurgeApiError } from '../src/errors'
import type { Folder, Tag } from '../src/types'
import {
  browserAccess,
  browserFolder,
  browserKinds,
  browserListFilters,
  browserRoot,
  browserTags,
  gridColumns,
  gridKeyTarget,
  hasActiveFilters,
  mediaDetails,
  PUBLIC_BROWSER_ACCESS,
} from '../src/ui/browser'
import { createTranslate } from '../src/ui/i18n'
import { delegatedToken, imageMedia, videoMedia } from './fixtures'

/** Navigateur de médias sans framework (.claude/architecture-browse.md § 7.2 et § 7.4) : droits, filtres, clavier, dossiers. */

const folder = (id: string, name: string, parentId: string | null = null): Folder =>
  ({ id, parentId, name, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })

describe('droits de l\'identifiant', () => {
  it('clé publique ou rien : la liste publique, sans dossiers', async () => {
    expect(await browserAccess(publishableCredential('sm_pk_test'))).toEqual(PUBLIC_BROWSER_ACCESS)
    expect(await browserAccess(NO_CREDENTIAL)).toEqual(PUBLIC_BROWSER_ACCESS)
  })

  it('jeton délégué : ses portées et son dossier ; jeton illisible : tout est proposé', async () => {
    const exp = Math.floor(Date.now() / 1000) + 900
    const of = (claims: { scopes: string[], folder?: string }) => browserAccess(delegatedCredential(() => delegatedToken({ ...claims, exp })))
    expect(await of({ scopes: ['media:read'] })).toEqual({ folders: true, manageFolders: false, upload: false, privateMedia: true, rootFolder: null })
    expect(await of({ scopes: ['media:read', 'media:write'], folder: 'f1' })).toEqual({ folders: true, manageFolders: true, upload: false, privateMedia: true, rootFolder: 'f1' })
    expect(await of({ scopes: ['media:upload', 'media:write'] })).toMatchObject({ folders: false, manageFolders: false, upload: true })
    expect(await browserAccess(delegatedCredential(() => 'opaque'))).toMatchObject({ folders: true, manageFolders: true, upload: true, rootFolder: null })
    await expect(browserAccess(delegatedCredential(() => Promise.reject(new Error('401'))))).rejects.toThrow('401')
  })
})

describe('filtres', () => {
  it('sans recherche : le contenu direct du dossier ; avec : ses sous-dossiers aussi', () => {
    expect(browserListFilters()).toEqual({ query: {}, filters: { folder: 'root', recursive: undefined } })
    expect(browserListFilters({ kind: 'image', folder: 'f1' }, { sort: 'name' })).toEqual({ query: { kind: 'image' }, filters: { sort: 'name', folder: 'f1', recursive: undefined } })
    expect(browserListFilters({ folder: 'f1' }, { folder: 'f2', q: 'plage' }).filters).toEqual({ folder: 'f2', q: 'plage', recursive: true })
    expect(browserListFilters({}, { q: '  ' }).filters.recursive).toBeUndefined()
    expect(browserListFilters({ recursive: true }).filters).toEqual({ folder: 'root', recursive: true })
  })

  it('dossier de départ : celui du jeton est la racine', () => {
    expect(browserRoot({ folder: 'root' })).toBeNull()
    expect(browserRoot({ folder: 'f1' })).toBe('f1')
    expect(browserRoot({ folder: 'f1' }, { rootFolder: 'f1' })).toBeNull()
    expect(browserFolder({ folder: 'root' }, 'f1')).toBe('f1')
    expect(browserFolder({ folder: 'f2' }, 'f1')).toBe('f2')
  })

  it('filtres actifs : ni le dossier ni le tri', () => {
    expect(hasActiveFilters({ folder: 'f1', sort: 'name', q: ' ', tags: [] })).toBe(false)
    expect([{ q: 'a' }, { kind: 'image' as const }, { visibility: 'private' as const }, { tags: ['a'] }, { untagged: true }].every(filters => hasActiveFilters(filters))).toBe(true)
  })

  it('genres et étiquettes proposés : seulement ceux que la liste imposée laisse choisir', () => {
    expect(browserKinds()).toEqual(['image', 'video', 'audio'])
    expect(browserKinds({ kind: ['image', 'video'] })).toEqual(['image', 'video'])
    expect(browserKinds({ kind: 'image' })).toEqual(['image'])
    const tags = ['a', 'b', 'c'].map(slug => ({ id: slug, slug, name: slug }) as Tag)
    const slugs = (query: Parameters<typeof browserTags>[1]) => browserTags(tags, query).map(tag => tag.slug)
    expect(slugs({})).toEqual(['a', 'b', 'c'])
    expect(slugs({ tags: ['a'] })).toEqual(['b', 'c'])
    expect(slugs({ tags: ['a', 'b'] })).toEqual(['a', 'b'])
    expect(slugs({ tags: ['a', 'b'], tagMatch: 'all' })).toEqual(['c'])
    expect(slugs({ untagged: true })).toEqual([])
  })
})

describe('détails et clavier', () => {
  it('détails d\'un média, dans la langue de l\'utilisateur', () => {
    const t = createTranslate('fr')
    expect(mediaDetails(imageMedia, 'fr', t).join(' | ')).toMatch(/^Image \| 3000 × 2000 \| 2,3\sMo$/)
    const details = mediaDetails({ ...videoMedia, visibility: 'private', duration: 83, processing: { ...videoMedia.processing!, status: 'pending' } }, 'fr', t)
    expect(details[0]).toBe('Vidéo')
    expect(details).toContain('1:23')
    expect(details.slice(-2)).toEqual(['Privé', 'En attente de traitement'])
  })

  it('grille : flèches, Début et Fin, dernière ligne incomplète, bords', () => {
    const target = (key: string, index: number, modifiers = {}) => gridKeyTarget({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers }, index, 10, 4)
    expect([target('ArrowRight', 3), target('ArrowLeft', 4), target('ArrowDown', 1), target('ArrowUp', 5)]).toEqual([4, 3, 5, 1])
    // Trois lignes : 0–3, 4–7, 8–9.
    expect(target('ArrowDown', 7)).toBe(9)
    expect([target('ArrowDown', 8), target('ArrowUp', 2), target('ArrowLeft', 0), target('ArrowRight', 9)]).toEqual([null, null, null, null])
    expect([target('Home', 6), target('End', 6)]).toEqual([0, 9])
    expect([target('a', 1), target('End', 1, { ctrlKey: true })]).toEqual([null, null])
    expect(gridColumns([{ offsetTop: 8 }, { offsetTop: 8 }, { offsetTop: 8 }, { offsetTop: 200 }])).toBe(3)
    expect(gridColumns([])).toBe(1)
  })
})

describe('dossiers tenus à jour', () => {
  function setup(initial: Folder[]) {
    const api = {
      list: vi.fn(async () => initial),
      create: vi.fn(async ({ name, parentId }: { name: string, parentId?: string | null }) => folder('new', name, parentId ?? null)),
      update: vi.fn(async (id: string, changes: { name?: string, parentId?: string | null }) => ({ ...initial.find(item => item.id === id)!, ...changes })),
      remove: vi.fn(async () => {}),
    }
    return { api, store: createFolderList({ client: { folders: api } }) }
  }
  const FOLDERS = [folder('a', 'Produits'), folder('b', '2026', 'a'), folder('c', 'Été', 'b')]

  it('création, renommage, déplacement : l\'arbre suit, sans tout relire', async () => {
    const { api, store } = setup(FOLDERS)
    const states: FolderListState[] = []
    store.subscribe(state => states.push(state))
    await store.load()
    expect(states.map(state => state.status)).toEqual(['loading', 'ready'])
    await store.create('Hiver', 'b')
    expect(store.state.tree.children.get('b')!.map(item => item.name)).toEqual(['Été', 'Hiver'])
    await store.rename('b', '2027')
    expect(folderPathLabel(store.state.tree, 'c')).toBe('Produits / 2027 / Été')
    await store.move('c', null)
    expect(folderPathLabel(store.state.tree, 'c')).toBe('Été')
    expect(api.list).toHaveBeenCalledTimes(1)
  })

  it('suppression : les sous-dossiers remontent dans le parent', async () => {
    const { api, store } = setup(FOLDERS)
    await store.load()
    await store.remove('b')
    expect(api.remove).toHaveBeenCalledWith('b', { moveContentToParent: true })
    expect(folderPathLabel(store.state.tree, 'c')).toBe('Produits / Été')
  })

  it('refus : levé, arbre inchangé ; dossier disparu : arbre relu', async () => {
    const { api, store } = setup(FOLDERS)
    await store.load()
    const { tree } = store.state
    api.create.mockRejectedValueOnce(new SurgeApiError({ status: 409, code: 'FOLDER_NAME_TAKEN' }))
    await expect(store.create('Produits')).rejects.toMatchObject({ code: 'FOLDER_NAME_TAKEN' })
    expect(store.state.tree).toBe(tree)
    api.update.mockRejectedValueOnce(new SurgeApiError({ status: 404, code: 'FOLDER_NOT_FOUND' }))
    await expect(store.rename('b', 'x')).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' })
    expect(api.list).toHaveBeenCalledTimes(2)
  })

  it('lecture refusée : erreur gardée ; après `destroy`, plus rien', async () => {
    const { api, store } = setup(FOLDERS)
    api.list.mockRejectedValueOnce(new SurgeApiError({ status: 403, code: 'FORBIDDEN' }))
    await store.load()
    expect(store.state).toMatchObject({ status: 'error', error: { code: 'FORBIDDEN' } })
    store.destroy()
    await store.load()
    expect(api.list).toHaveBeenCalledTimes(1)
  })
})
