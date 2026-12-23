import type { Folder, Media, MediaListQuery, SurgeClient, Tag, TokenScope } from '@surge-media/client'
import { SurgeApiError } from '@surge-media/client'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Component, h, nextTick } from 'vue'
import { createSurgeMedia, SmGallery, SmMediaBrowser } from '../src'
import { audioMedia, imageMedia, videoMedia } from '../../client/tests/fixtures'

let wrapper: VueWrapper | null = null

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const folder = (id: string, name: string, parentId: string | null = null): Folder =>
  ({ id, parentId, name, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })
const FOLDERS = [folder('f1', 'Produits'), folder('f2', 'Été', 'f1'), folder('f3', 'Presse')]
const TAGS = [{ id: 't1', slug: 'mer', name: 'Mer', color: 'blue', level: 'project' }, { id: 't2', slug: 'nuit', name: 'Nuit', color: 'violet', level: 'project' }] as Tag[]

function image(id: number, changes: Partial<Media> = {}): Media {
  return { ...imageMedia, id: `m${id}`, title: `Photo ${id}`, altText: null, ...changes }
}
const images = (count: number) => Array.from({ length: count }, (_, index) => image(index + 1))

interface FakeOptions { media?: Media[], scopes?: TokenScope[] | null, folders?: Folder[], tokenFolder?: string }

/** Client factice : filtre par dossier et par texte comme le serveur ; `scopes: null` = clé publique. */
function fakeClient({ media = images(3), scopes = ['media:read'], folders = FOLDERS, tokenFolder }: FakeOptions = {}) {
  const list = vi.fn(async (query: MediaListQuery) => {
    const found = media.filter(item => (query.folder === undefined || query.recursive || item.folderId === (query.folder === 'root' ? null : query.folder)) && (!query.q || item.title!.includes(query.q)))
    const from = Number(query.cursor ?? 0)
    const end = from + (query.limit ?? 24)
    return { items: found.slice(from, end), nextCursor: end < found.length ? String(end) : null, ...(query.withTotal ? { total: found.length } : {}) }
  })
  const getMany = vi.fn(async (ids: readonly string[]) => media.filter(item => ids.includes(item.id)))
  const api = {
    list: vi.fn(async () => folders),
    create: vi.fn(async ({ name, parentId }: { name: string, parentId?: string | null }) => folder('new', name, parentId ?? null)),
    update: vi.fn(async (id: string, changes: Partial<Folder>) => ({ ...folders.find(item => item.id === id)!, ...changes })),
    remove: vi.fn(async () => {}),
  }
  const observeView = vi.fn(() => () => {})
  const authorization = vi.fn(async (): Promise<string | null> => 'Bearer x')
  const client = {
    media: { list, getMany },
    folders: api,
    tags: { list: vi.fn(async () => TAGS) },
    credential: { kind: scopes ? 'delegated' : 'publishable', authorization, claims: () => (scopes ? { scopes, folder: tokenFolder } : null) },
    analytics: { enabled: true, views: true, playback: true, observeView, trackPlayback: vi.fn(() => () => {}) },
  } as unknown as SurgeClient
  return { client, list, getMany, api, observeView, authorization, lastQuery: () => list.mock.lastCall![0] }
}

async function show(props: Record<string, unknown>, client?: SurgeClient, slots: Record<string, unknown> = {}) {
  wrapper = mount(SmMediaBrowser as Component, { attachTo: document.body, props, slots, global: { plugins: [createSurgeMedia({ client, loadProject: false })] } }) as VueWrapper
  await flushPromises()
  return wrapper
}

const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)]
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent!.trim()) === text)!
const click = async (element: HTMLElement) => {
  element.focus()
  element.click()
  await flushPromises()
}
const checks = () => all<HTMLInputElement>('.sm-browser__item input[type="checkbox"]')
const names = () => all('.sm-browser__item .sm-browser__name').map(node => node.textContent)
const announced = () => one('.sm-browser > [role="status"]').textContent
const select = async (label: string, value: string) => {
  const id = all<HTMLLabelElement>('.sm-browser label').find(node => node.textContent!.trim() === label)!.htmlFor
  const field = document.getElementById(id) as HTMLSelectElement
  field.value = value
  field.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}
const search = async (text: string) => {
  const input = one<HTMLInputElement>('.sm-browser__search')
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
}

describe('SmMediaBrowser : dossiers et filtres', () => {
  const media = [image(1), image(2, { folderId: 'f1' }), image(3, { folderId: 'f2' })]

  it('ouvre un dossier, remonte par le fil d\'Ariane ; le focus suit le dossier affiché', async () => {
    const { client, lastQuery } = fakeClient({ media })
    await show({}, client)
    expect(lastQuery()).toEqual({ folder: 'root', limit: 24, withTotal: true })
    expect(all('.sm-browser__folder').map(node => node.textContent!.trim())).toEqual(['Presse', 'Produits'])
    await click(button('Produits'))
    expect(lastQuery()).toMatchObject({ folder: 'f1' })
    expect(names()).toEqual(['Photo 2'])
    const current = one('.sm-breadcrumb [aria-current="location"]')
    expect(current.textContent).toBe('Produits')
    expect(document.activeElement).toBe(current)
    expect(wrapper!.emitted('update:filters')!.at(-1)).toEqual([{ folder: 'f1' }])
    await click(button('Médias', one('.sm-breadcrumb')))
    expect(wrapper!.emitted('update:filters')!.at(-1)).toEqual([{}])
    expect(names()).toEqual(['Photo 1'])
  })

  it('recherche : dossier affiché et sous-dossiers, nombre annoncé ; aucun résultat : filtres à effacer', async () => {
    const { client, list, lastQuery } = fakeClient({ media })
    await show({ filters: { folder: 'f1' } }, client)
    expect(one('.sm-browser__toolbar label').textContent).toBe('Rechercher dans « Produits »')
    expect(announced()).toBe('')
    const calls = list.mock.calls.length
    await search('Photo')
    expect(list).toHaveBeenCalledTimes(calls + 1)
    expect(lastQuery()).toMatchObject({ folder: 'f1', recursive: true, q: 'Photo' })
    expect(announced()).toBe('Médias trouvés : 3.')
    expect(all('.sm-browser__folder')).toHaveLength(0)
    await search('rien')
    expect(announced()).toBe('Aucun média ne correspond à ces filtres.')
    await click(button('Effacer les filtres'))
    expect(lastQuery()).toEqual({ folder: 'f1', limit: 24, withTotal: true })
    expect(document.activeElement).toBe(one('.sm-browser__search'))
  })

  it('genre, tri et étiquettes ; genres limités à ceux que l\'application impose', async () => {
    const { client, lastQuery } = fakeClient({ media: [image(1, { tags: TAGS })] })
    await show({ controls: ['kind', 'sort', 'tags'], query: { kind: ['image', 'video'], sort: 'name' } }, client)
    expect(all<HTMLOptionElement>('.sm-browser__toolbar select:first-of-type option').map(node => node.value)).toEqual(['', 'image', 'video', 'newest', 'oldest', 'name', 'size'])
    expect(one('.sm-browser__chips').textContent).toBe('MerNuit')
    await select('Genre', 'video')
    expect(lastQuery().kind).toEqual(['video'])
    await select('Tri', 'size')
    expect(lastQuery().sort).toBe('size')
    const tags = all<HTMLInputElement>('.sm-browser__tag-list input')
    await click(tags[0]!)
    await click(tags[1]!)
    expect(lastQuery().tags).toEqual(['mer', 'nuit'])
    expect(one('.sm-browser__summary').textContent!.trim()).toBe('Étiquettes (2)')
  })

  it('filtre sans résultat : dit que les sous-dossiers ne sont pas compris', async () => {
    const { client } = fakeClient({ media: [image(1, { folderId: 'f3' })] })
    await show({ filters: { visibility: 'private' }, controls: ['visibility'] }, client)
    expect(one('.sm-browser__empty p').textContent!.trim()).toBe('Aucun média de ce dossier ne correspond à ces filtres, sans compter ses sous-dossiers.')
    await click(button('Presse'))
    expect(names()).toEqual(['Photo 1'])
  })

  it('clé publique : la liste publique, sans dossiers ni filtre de visibilité', async () => {
    const { client, api, lastQuery } = fakeClient({ scopes: null })
    await show({ controls: ['search', 'visibility'] }, client)
    expect(api.list).not.toHaveBeenCalled()
    expect(lastQuery()).toEqual({ limit: 24, withTotal: true })
    expect(one('.sm-breadcrumb')).toBeNull()
    expect(all('.sm-browser__toolbar select')).toHaveLength(0)
    expect(names()).toHaveLength(3)
  })

  it('dossier de départ : ses sous-dossiers seulement ; celui du jeton tient lieu de racine', async () => {
    const limited = fakeClient({ media })
    await show({ query: { folder: 'f1' }, rootLabel: undefined }, limited.client)
    expect(limited.lastQuery()).toMatchObject({ folder: 'f1' })
    expect(all('.sm-breadcrumb li').map(node => node.textContent!.trim())).toEqual(['Produits'])
    expect(all('.sm-browser__folder').map(node => node.textContent!.trim())).toEqual(['Été'])
    wrapper!.unmount()
    const token = fakeClient({ tokenFolder: 'f9' })
    await show({ query: { folder: 'f9' } }, token.client)
    expect(token.lastQuery()).toMatchObject({ folder: 'root' })
    expect(all('.sm-browser__folder')).toHaveLength(2)
  })

  it('jeton refusé : erreur montrée ; « Réessayer » relit les droits puis les médias', async () => {
    const { client, list, authorization } = fakeClient()
    authorization.mockRejectedValueOnce(new Error('401'))
    list.mockRejectedValueOnce(new Error('401'))
    await show({}, client)
    expect(one('[role="alert"]').textContent!.trim()).not.toBe('')
    expect(wrapper!.emitted('error')).toHaveLength(1)
    await click(button('Réessayer'))
    expect(one('[role="alert"]')).toBeNull()
    expect(names()).toHaveLength(3)
    expect(one('.sm-breadcrumb')).not.toBeNull()
  })

  it('état vide selon le cas, emplacement `empty`, grille ou liste', async () => {
    const { client } = fakeClient({ media: [image(1, { folderId: 'f1' })] })
    await show({ 'onUpdate:layout': () => {} }, client)
    expect(one('.sm-browser__empty').textContent!.trim()).toBe('Aucun média dans ce dossier.')
    await wrapper!.setProps({ folders: false })
    await flushPromises()
    expect(names()).toEqual(['Photo 1'])
    expect(one('.sm-browser__details')).toBeNull()
    await click(button('Liste'))
    await wrapper!.setProps({ layout: 'list' })
    expect(one('.sm-browser__details').textContent).toContain('3000 × 2000')
    wrapper!.unmount()
    await show({}, fakeClient({ media: [], folders: [] }).client, { empty: ({ reason }: { reason: string }) => h('p', { id: 'vide' }, reason) })
    expect(one('#vide').textContent).toBe('empty')
  })
})

describe('SmMediaBrowser : choix', () => {
  it('plusieurs : cases nommées et décrites, ordre du choix, `max` refusé et annoncé', async () => {
    const { client } = fakeClient()
    await show({ selection: 'multiple', max: 2 }, client)
    expect(checks().map(node => node.getAttribute('aria-label'))).toEqual(['Photo 1', 'Photo 2', 'Photo 3'])
    expect(document.getElementById(checks()[0]!.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Image · 3000 × 2000 · /)
    await click(checks()[2]!)
    await click(checks()[0]!)
    expect(wrapper!.emitted('update:modelValue')!.at(-1)).toEqual([['m3', 'm1']])
    expect((wrapper!.emitted('change')!.at(-1)![0] as Media[]).map(media => media.title)).toEqual(['Photo 3', 'Photo 1'])
    expect(one('.sm-browser__count').textContent!.trim()).toBe('Médias choisis : 2 sur 2.')
    await click(checks()[1]!)
    expect(checks().map(node => node.checked)).toEqual([true, false, true])
    expect(one('.sm-browser__notice').textContent!.trim()).toBe('2 médias au plus : retirez-en un d\'abord.')
    expect(announced()).toBe('2 médias au plus : retirez-en un d\'abord.')
    expect(wrapper!.emitted('change')).toHaveLength(2)
    await click(checks()[0]!)
    expect(one('.sm-browser__notice')).toBeNull()
  })

  it('un seul : bouton `aria-pressed`, un second clic le retire', async () => {
    const { client } = fakeClient()
    await show({ 'selection': 'single', 'modelValue': 'm2', 'onUpdate:modelValue': (value: string | null) => wrapper!.setProps({ modelValue: value }) }, client)
    const pressed = () => all('.sm-browser__choice').map(node => node.getAttribute('aria-pressed'))
    expect(pressed()).toEqual(['false', 'true', 'false'])
    expect(one('.sm-browser__count').textContent!.trim()).toBe('Média choisi : Photo 2.')
    // Nommé par le texte qu'il montre, décrit par ce qu'il ne montre pas.
    const [first] = all('.sm-browser__choice')
    expect(first!.hasAttribute('aria-label')).toBe(false)
    expect(first!.textContent).toContain('Photo 1')
    expect(document.getElementById(first!.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Image · /)
    await click(all('.sm-browser__choice')[0]!)
    expect(pressed()).toEqual(['true', 'false', 'false'])
    await click(all('.sm-browser__choice')[0]!)
    expect((wrapper!.props() as { modelValue: unknown }).modelValue).toBeNull()
    expect(one('.sm-browser__selection')).toBeNull()
  })

  it('seulement les médias choisis : gardés d\'un dossier à l\'autre, décochés sans disparaître, introuvables à retirer', async () => {
    const { client } = fakeClient({ media: [image(1), image(2, { folderId: 'f1' })] })
    await show({ selection: 'multiple', modelValue: ['m1', 'perdu'] }, client)
    await click(button('Produits'))
    await click(checks()[0]!)
    expect(wrapper!.emitted('update:modelValue')!.at(-1)).toEqual([['m1', 'perdu', 'm2']])
    await click(button('Voir seulement les médias choisis'))
    expect(names()).toEqual(['Photo 1', 'Photo 2'])
    expect(one('.sm-browser__toolbar')).toBeNull()
    expect(one('.sm-browser__lost').textContent).toContain('Média introuvable')
    await click(checks()[0]!)
    expect(checks().map(node => node.checked)).toEqual([false, true])
    await click(button('Retirer', one('.sm-browser__lost')))
    expect(wrapper!.emitted('update:modelValue')!.at(-1)).toEqual([['m2']])
    expect(one('.sm-browser__lost')).toBeNull()
    await click(button('Tout désélectionner'))
    expect(wrapper!.emitted('update:modelValue')!.at(-1)).toEqual([[]])
    expect(one('.sm-breadcrumb [aria-current]').textContent).toBe('Produits')
  })

  it('clavier : flèches entre les cases, « Passer la liste », suite de la liste', async () => {
    const { client } = fakeClient({ media: images(5) })
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.floor([...document.querySelectorAll('.sm-browser__item')].indexOf(this) / 2) * 100
    })
    await show({ selection: 'multiple', pageSize: 4 }, client)
    const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    checks()[0]!.focus()
    press('ArrowDown')
    expect(document.activeElement).toBe(checks()[2])
    press('End')
    expect(document.activeElement).toBe(checks()[3])
    await click(button('Passer la liste des médias'))
    expect(document.activeElement).toBe(one('.sm-browser__end'))
    await click(button('Afficher plus de médias'))
    expect(document.activeElement).toBe(checks()[4])
    expect(announced()).toBe('Médias affichés : 5 sur 5.')
  })

  it('dans le formulaire de l\'application : aucun champ ne lui appartient, aucun bouton ne l\'envoie', async () => {
    const { client } = fakeClient({ scopes: ['media:read', 'media:write'] })
    const Host = { render: () => h('form', { id: 'produit' }, h(SmMediaBrowser, { selection: 'multiple', folderActions: true, preview: true, controls: ['search', 'kind', 'visibility', 'tags', 'sort', 'layout'] })) }
    wrapper = mount(Host, { attachTo: document.body, global: { plugins: [createSurgeMedia({ client, loadProject: false })] } }) as VueWrapper
    await flushPromises()
    await click(button('Nouveau dossier'))
    const form = one<HTMLFormElement>('#produit')
    const fields = [...form.querySelectorAll('input, select')]
    expect(fields.length).toBeGreaterThan(8)
    expect(fields.filter(field => field.getAttribute('form') !== '')).toEqual([])
    expect([...form.querySelectorAll('button')].filter(node => node.type !== 'button')).toEqual([])
  })
})

describe('SmMediaBrowser : ouverture et signal', () => {
  it('sans choix : bouton si l\'application écoute `open` ou montre en grand', async () => {
    const { client } = fakeClient()
    await show({}, client)
    expect(all('button.sm-browser__choice')).toHaveLength(0)
    wrapper!.unmount()
    const onOpen = vi.fn()
    await show({ onOpen }, client)
    await click(all('.sm-browser__choice')[1]!)
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }), 1)
    expect(one('dialog.sm-lightbox')).toBeNull()
  })

  it('« Voir en grand » à côté du choix : visionneuse, focus rendu au dernier média vu', async () => {
    const { client } = fakeClient({ media: [image(1), { ...videoMedia, id: 'v1' }, { ...audioMedia, id: 'a1' }] })
    await show({ selection: 'multiple', preview: true }, client)
    await click(button('Voir « Photo 1 » en grand'))
    const dialog = one<HTMLDialogElement>('dialog.sm-lightbox')
    expect(dialog.open).toBe(true)
    await click(button('Média suivant', dialog))
    await click(button('Fermer', dialog))
    await nextTick()
    expect(document.activeElement).toBe(all('.sm-browser__enlarge')[1])
    expect(wrapper!.emitted('update:modelValue')).toBeUndefined()
  })

  it('choisir n\'est pas regarder : aucune vue comptée, contrairement à la galerie', async () => {
    const { client, observeView } = fakeClient()
    await show({ selection: 'multiple', preview: true }, client)
    await click(button('Voir « Photo 1 » en grand'))
    expect(observeView).not.toHaveBeenCalled()
    wrapper!.unmount()
    wrapper = mount(SmGallery, { attachTo: document.body, props: { media: images(2) }, global: { plugins: [createSurgeMedia({ client, loadProject: false })] } }) as unknown as VueWrapper
    await flushPromises()
    expect(observeView).toHaveBeenCalledTimes(2)
  })
})

describe('SmMediaBrowser : actions sur les dossiers', () => {
  const WRITE: TokenScope[] = ['media:read', 'media:write']
  const dialog = () => one<HTMLDialogElement>('dialog.sm-dialog')
  const status = () => one('.sm-folder-actions > [role="status"]').textContent
  const type = async (text: string) => {
    const input = dialog().querySelector('input')!
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    return input
  }

  it('seulement si l\'application le demande et si le jeton le permet', async () => {
    await show({}, fakeClient({ scopes: WRITE }).client)
    expect(one('.sm-folder-actions')).toBeNull()
    wrapper!.unmount()
    await show({ folderActions: true }, fakeClient().client)
    expect(one('.sm-folder-actions')).toBeNull()
  })

  it('créer dans le dossier affiché : nom obligatoire, refus du serveur écrit, puis dossier ajouté et annoncé', async () => {
    const { client, api } = fakeClient({ scopes: WRITE })
    await show({ folderActions: true }, client)
    expect(all('.sm-folder-actions > button').map(node => node.textContent!.trim())).toEqual(['Nouveau dossier'])
    await click(button('Produits'))
    await click(button('Nouveau dossier'))
    expect(dialog().open).toBe(true)
    expect(document.getElementById(dialog().getAttribute('aria-labelledby')!)!.textContent!.trim()).toBe('Nouveau dossier dans « Produits »')
    await click(button('Créer'))
    expect(dialog().querySelector('input')!.getAttribute('aria-invalid')).toBe('true')
    expect(api.create).not.toHaveBeenCalled()
    api.create.mockRejectedValueOnce(new SurgeApiError({ status: 409, code: 'FOLDER_NAME_TAKEN' }))
    const input = await type(' Hiver ')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(dialog().querySelector('[role="alert"]')!.textContent!.trim()).toBe('Un dossier porte déjà ce nom ici.')
    await click(button('Créer'))
    expect(api.create).toHaveBeenLastCalledWith({ name: 'Hiver', parentId: 'f1' })
    expect(dialog().open).toBe(false)
    expect(status()).toBe('Dossier « Hiver » créé.')
    expect(all('.sm-browser__folder').map(node => node.textContent!.trim())).toEqual(['Été', 'Hiver'])
  })

  it('renommer, déplacer, supprimer : le contenu remonte, le navigateur aussi', async () => {
    const { client, api, lastQuery } = fakeClient({ scopes: WRITE })
    await show({ folderActions: true, filters: { folder: 'f2' } }, client)
    await click(button('Renommer'))
    expect(dialog().querySelector('input')!.value).toBe('Été')
    await type('Été 2027')
    await click(button('Renommer', dialog()))
    expect(one('.sm-breadcrumb [aria-current]').textContent).toBe('Été 2027')
    await click(button('Déplacer'))
    expect([...dialog().querySelectorAll('option')].map(node => node.textContent!.trim())).toEqual(['Médias', 'Presse'])
    const field = dialog().querySelector('select')!
    field.value = 'f3'
    field.dispatchEvent(new Event('change', { bubbles: true }))
    await click(button('Déplacer', dialog()))
    expect(api.update).toHaveBeenLastCalledWith('f2', { parentId: 'f3' })
    await click(button('Supprimer'))
    expect(dialog().textContent).toContain('déplacés dans « Presse »')
    await click(button('Supprimer le dossier'))
    expect(api.remove).toHaveBeenCalledWith('f2', { moveContentToParent: true })
    expect(lastQuery()).toMatchObject({ folder: 'f3' })
    expect(document.activeElement).toBe(button('Nouveau dossier'))
  })
})
