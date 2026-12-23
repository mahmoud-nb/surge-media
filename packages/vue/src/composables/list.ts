import {
  createMediaList,
  type Media,
  type MediaListFilters,
  type MediaListOptions,
  type MediaListState,
  type MediaListStatus,
  type MediaListStore,
  type SurgeApiError,
} from '@surge-media/client'
import { computed, type ComputedRef, type MaybeRefOrGetter, onMounted, onScopeDispose, type ShallowRef, shallowRef, toValue, watch } from 'vue'
import { useSurgeMedia } from '../context'

export interface UseMediaListOptions extends Omit<MediaListOptions, 'client' | 'query'> {
  /** Filtres imposés par l'application, suivis s'ils changent. */
  query?: MaybeRefOrGetter<MediaListFilters | undefined>
  /** Faux : aucune lecture tant qu'il ne devient pas vrai (vrai par défaut). */
  enabled?: MaybeRefOrGetter<boolean>
}

export interface UseMediaListResult {
  /** État complet de la liste (objet immuable, remplacé à chaque changement). */
  state: ShallowRef<MediaListState>
  items: ComputedRef<readonly Media[]>
  total: ComputedRef<number | null>
  status: ComputedRef<MediaListStatus>
  hasMore: ComputedRef<boolean>
  error: ComputedRef<SurgeApiError | null>
  /** Filtres de l'utilisateur, à jour dès la frappe. */
  filters: ComputedRef<Readonly<MediaListFilters>>
  /** Liste du client ; null sans client (plugin sans identifiant). */
  list: MediaListStore | null
  load: () => Promise<void>
  loadMore: () => Promise<void>
  retry: () => Promise<void>
  setFilters: (changes: MediaListFilters) => void
  resetFilters: (filters?: MediaListFilters) => void
  prepend: (media: Media) => void
  update: (media: Media) => void
  remove: (id: string) => void
}

/**
 * Liste de médias (`createMediaList` du client) rendue réactive : première page lue au montage, dans le navigateur
 * seulement, filtres imposés suivis, adresses signées et préparations tenues à jour ; tout s'arrête avec le
 * composant. Sans client, la liste reste vide (`idle`) et les méthodes ne font rien.
 */
export function useMediaList(options: UseMediaListOptions = {}): UseMediaListResult {
  const { client } = useSurgeMedia()
  const { query, enabled = true, ...rest } = options
  const list = client ? createMediaList({ ...rest, client, query: toValue(query) }) : null
  const state = shallowRef<MediaListState>(list?.state ?? { status: 'idle', items: [], total: null, hasMore: false, error: null, filters: { ...options.filters } })

  onMounted(() => {
    if (!list) return
    list.subscribe((next) => { state.value = next })
    watch(() => toValue(enabled), (on) => {
      if (on && list.state.status === 'idle') void list.load()
    }, { immediate: true })
  })
  watch(() => toValue(query), next => list?.setQuery(next ?? {}), { deep: true })
  onScopeDispose(() => list?.destroy())

  return {
    state,
    items: computed(() => state.value.items),
    total: computed(() => state.value.total),
    status: computed(() => state.value.status),
    hasMore: computed(() => state.value.hasMore),
    error: computed(() => state.value.error),
    filters: computed(() => state.value.filters),
    list,
    load: async () => list?.load(),
    loadMore: async () => list?.loadMore(),
    retry: async () => list?.retry(),
    setFilters: changes => list?.setFilters(changes),
    resetFilters: filters => list?.resetFilters(filters),
    prepend: media => list?.prepend(media),
    update: media => list?.update(media),
    remove: id => list?.remove(id),
  }
}
