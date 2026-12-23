import type { SurgeClient } from '../client'
import { isSurgeApiError, SurgeApiError } from '../errors'
import type { Folder } from '../types'
import { buildFolderTree, type FolderTree } from './folders'

/**
 * Dossiers du projet sans framework (navigateur de médias ; .claude/architecture-browse.md § 6) : lus une fois, en entier,
 * puis tenus à jour par les écritures faites ici. État immuable et `subscribe`, comme la liste de médias.
 */

export type FolderListStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FolderListState {
  readonly status: FolderListStatus
  /** Arbre des dossiers ; celui de la lecture précédente reste là pendant `loading`. */
  readonly tree: FolderTree
  readonly error: SurgeApiError | null
}

export interface FolderListStore {
  readonly state: FolderListState
  /** Lit tous les dossiers (à l'affichage, ou pour tout relire) ; une erreur est gardée dans l'état. */
  load: () => Promise<void>
  /**
   * Écritures : l'arbre suit dès la réponse. Un refus est levé (`SurgeApiError`), pour être montré près de l'action ;
   * un dossier disparu entre-temps fait aussi relire l'arbre.
   */
  create: (name: string, parentId?: string | null) => Promise<Folder>
  rename: (id: string, name: string) => Promise<Folder>
  move: (id: string, parentId: string | null) => Promise<Folder>
  /** Supprime un dossier ; ses médias et ses sous-dossiers remontent dans son parent, aucun média n'est supprimé. */
  remove: (id: string) => Promise<void>
  subscribe: (listener: (state: FolderListState) => void) => () => void
  destroy: () => void
}

export function createFolderList(options: { client: { folders: SurgeClient['folders'] } }): FolderListStore {
  const { folders: api } = options.client
  let folders: readonly Folder[] = []
  let state: FolderListState = { status: 'idle', tree: buildFolderTree([]), error: null }
  let controller: AbortController | null = null
  let destroyed = false
  const listeners = new Set<(state: FolderListState) => void>()

  function publish(changes: Partial<FolderListState>) {
    if (destroyed) return
    state = { ...state, ...changes }
    for (const listener of listeners) listener(state)
  }

  function replace(next: readonly Folder[]) {
    folders = next
    publish({ tree: buildFolderTree(folders) })
  }

  async function load() {
    if (destroyed) return
    controller?.abort()
    const current = new AbortController()
    controller = current
    publish({ status: 'loading', error: null })
    try {
      const read = await api.list({ signal: current.signal })
      if (current.signal.aborted) return
      folders = read
      publish({ status: 'ready', tree: buildFolderTree(folders) })
    }
    catch (cause) {
      if (current.signal.aborted) return
      const error = isSurgeApiError(cause) ? cause : new SurgeApiError({ status: 0, code: 'UNKNOWN', detail: cause instanceof Error ? cause.message : null, cause })
      publish({ status: 'error', error })
    }
  }

  async function write<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action()
    }
    catch (error) {
      if (isSurgeApiError(error) && error.code === 'FOLDER_NOT_FOUND') void load()
      throw error
    }
  }

  async function change(id: string, changes: { name?: string, parentId?: string | null }) {
    const folder = await write(() => api.update(id, changes))
    replace(folders.map(item => (item.id === id ? folder : item)))
    return folder
  }

  return {
    get state() { return state },
    load,
    async create(name, parentId = null) {
      const folder = await write(() => api.create({ name, parentId }))
      replace([...folders, folder])
      return folder
    },
    rename: (id, name) => change(id, { name }),
    move: (id, parentId) => change(id, { parentId }),
    async remove(id) {
      await write(() => api.remove(id, { moveContentToParent: true }))
      const parentId = folders.find(folder => folder.id === id)?.parentId ?? null
      replace(folders.filter(folder => folder.id !== id).map(folder => (folder.parentId === id ? { ...folder, parentId } : folder)))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    destroy() {
      destroyed = true
      controller?.abort()
      listeners.clear()
    },
  }
}
