import type { Folder, Media, MediaListQuery, SurgeClient, Tag, TokenScope, UploadRules } from '@surge-media/client'
import { flushPromises } from '@vue/test-utils'
import { vi } from 'vitest'
import { imageMedia } from '../../client/tests/fixtures'

/** Client factice et raccourcis du DOM, communs aux tests du navigateur, du sélecteur et du champ. */

export const folder = (id: string, name: string, parentId: string | null = null): Folder =>
  ({ id, parentId, name, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })
export const FOLDERS = [folder('f1', 'Produits'), folder('f2', 'Été', 'f1'), folder('f3', 'Presse')]
export const TAGS = [{ id: 't1', slug: 'mer', name: 'Mer', color: 'blue', level: 'project' }, { id: 't2', slug: 'nuit', name: 'Nuit', color: 'violet', level: 'project' }] as Tag[]

export function image(id: number, changes: Partial<Media> = {}): Media {
  return { ...imageMedia, id: `m${id}`, title: `Photo ${id}`, altText: null, ...changes }
}
export const images = (count: number) => Array.from({ length: count }, (_, index) => image(index + 1))

export interface FakeOptions { media?: Media[], scopes?: TokenScope[] | null, folders?: Folder[], tokenFolder?: string, uploadRules?: UploadRules | null }

/** Client factice : filtre par dossier et par texte comme le serveur ; `scopes: null` = clé publique. */
export function fakeClient({ media = images(3), scopes = ['media:read'], folders = FOLDERS, tokenFolder, uploadRules = null }: FakeOptions = {}) {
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
  const upload = vi.fn((_file: Blob, _fields: Record<string, unknown>) => new Promise<Media>((resolve) => { finish = resolve }))
  let finish: (media: Media) => void = () => {}
  const client = {
    uploadRules: vi.fn(async () => uploadRules),
    media: { list, getMany, upload },
    folders: api,
    tags: { list: vi.fn(async () => TAGS) },
    credential: { kind: scopes ? 'delegated' : 'publishable', authorization, claims: () => (scopes ? { scopes, folder: tokenFolder } : null) },
    analytics: { enabled: true, views: true, playback: true, observeView, trackPlayback: vi.fn(() => () => {}) },
  } as unknown as SurgeClient
  return { client, list, getMany, api, upload, finishUpload: (media: Media) => finish(media), observeView, authorization, lastQuery: () => list.mock.lastCall![0] }
}

export const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)]
export const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
export const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent!.trim()) === text)!
export const click = async (element: HTMLElement) => {
  element.focus()
  element.click()
  await flushPromises()
}
