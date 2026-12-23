import {
  buildFolderTree,
  createFolderList,
  type Folder,
  type FolderListState,
  type FolderListStatus,
  type FolderTree,
  type SurgeApiError,
} from '@surge-media/client'
import { computed, type ComputedRef, type MaybeRefOrGetter, onMounted, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { useSurgeMedia } from '../context'

export interface UseFoldersOptions {
  /** Faux : aucune lecture tant qu'il ne devient pas vrai (vrai par défaut). */
  enabled?: MaybeRefOrGetter<boolean>
}

export interface UseFoldersResult {
  /** Arbre des dossiers (`folderPath`, `flattenFolders`… du client le parcourent). */
  tree: ComputedRef<FolderTree>
  status: ComputedRef<FolderListStatus>
  error: ComputedRef<SurgeApiError | null>
  load: () => Promise<void>
  /** Écritures (portée `media:write`) : l'arbre suit ; un refus est levé (`SurgeApiError`). */
  create: (name: string, parentId?: string | null) => Promise<Folder>
  rename: (id: string, name: string) => Promise<Folder>
  move: (id: string, parentId: string | null) => Promise<Folder>
  /** Supprime un dossier ; son contenu remonte dans son parent. */
  remove: (id: string) => Promise<void>
}

/**
 * Dossiers du projet (`createFolderList` du client) rendus réactifs : lus au montage, dans le navigateur seulement. Il faut
 * un jeton délégué avec `media:read` : une clé publique ne voit pas les dossiers.
 */
export function useFolders(options: UseFoldersOptions = {}): UseFoldersResult {
  const { client } = useSurgeMedia()
  const list = client ? createFolderList({ client }) : null
  const state = shallowRef<FolderListState>(list?.state ?? { status: 'idle', tree: buildFolderTree([]), error: null })

  onMounted(() => {
    if (!list) return
    list.subscribe((next) => { state.value = next })
    watch(() => toValue(options.enabled ?? true), (on) => {
      if (on && list.state.status === 'idle') void list.load()
    }, { immediate: true })
  })
  onScopeDispose(() => list?.destroy())

  function required() {
    if (!list) throw new TypeError('useFolders: the plugin has no client.')
    return list
  }

  return {
    tree: computed(() => state.value.tree),
    status: computed(() => state.value.status),
    error: computed(() => state.value.error),
    load: async () => list?.load(),
    create: async (name, parentId) => required().create(name, parentId),
    rename: async (id, name) => required().rename(id, name),
    move: async (id, parentId) => required().move(id, parentId),
    remove: async id => required().remove(id),
  }
}
