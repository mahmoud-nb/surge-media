import {
  createMediaSelection,
  type Media,
  type MediaSelection,
  type MediaSelectionState,
  type SelectionEntry,
  type SelectionResult,
} from '@surge-media/client'
import { computed, type ComputedRef, type MaybeRefOrGetter, onMounted, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { useSurgeMedia } from '../context'

export interface UseMediaSelectionOptions {
  /** Plusieurs médias (faux par défaut : un nouveau choix remplace le précédent). */
  multiple?: MaybeRefOrGetter<boolean | undefined>
  /** Nombre de médias au plus, avec `multiple`. */
  max?: MaybeRefOrGetter<number | undefined>
  /** Identifiants de départ. */
  ids?: readonly string[]
}

export interface UseMediaSelectionResult {
  /** Identifiants choisis, dans l'ordre du choix. */
  ids: ComputedRef<readonly string[]>
  /** Un état par identifiant ; un média introuvable est gardé et signalé (`missing`). */
  entries: ComputedRef<readonly SelectionEntry[]>
  /** `max` est atteint. */
  full: ComputedRef<boolean>
  has: (id: string) => boolean
  /** Choisit ou retire un média ; un refus porte son motif. */
  toggle: (media: Media | string) => SelectionResult
  add: (media: Media | string) => SelectionResult
  remove: (id: string) => void
  /** Avance (−1) ou recule (+1) un média dans l'ordre. */
  move: (id: string, offset: -1 | 1) => boolean
  /** Remplace le choix ; donner des objets `Media` évite de les relire. */
  set: (media: readonly (Media | string)[]) => void
  clear: () => void
  /** Relit les médias en erreur. */
  retry: () => void
}

/**
 * Médias choisis (`createMediaSelection` du client) rendus réactifs. Ceux dont on ne donne que l'identifiant sont lus au
 * montage, dans le navigateur seulement.
 */
export function useMediaSelection(options: UseMediaSelectionOptions = {}): UseMediaSelectionResult {
  const { client } = useSurgeMedia()
  let mounted = false

  function create(ids: readonly string[]): MediaSelection {
    return createMediaSelection({
      client: client ?? { media: { getMany: async () => { throw new TypeError('useMediaSelection: the plugin has no client.') } } },
      multiple: toValue(options.multiple),
      max: toValue(options.max),
      ids,
    })
  }

  let selection = create(options.ids ?? [])
  const state = shallowRef<MediaSelectionState>(selection.state)

  function follow() {
    selection.subscribe((next) => { state.value = next })
  }

  onMounted(() => {
    mounted = true
    follow()
  })
  watch([() => toValue(options.multiple), () => toValue(options.max)], () => {
    const { ids } = selection.state
    selection.destroy()
    selection = create(ids)
    state.value = selection.state
    if (mounted) follow()
  })
  onScopeDispose(() => selection.destroy())

  /** Avant le montage, aucun abonné ne publie l'état. */
  function changed<T>(result: T): T {
    state.value = selection.state
    return result
  }

  return {
    ids: computed(() => state.value.ids),
    entries: computed(() => state.value.entries),
    full: computed(() => state.value.full),
    has: id => state.value.ids.includes(id),
    toggle: media => changed(selection.toggle(media)),
    add: media => changed(selection.add(media)),
    remove: id => changed(selection.remove(id)),
    move: (id, offset) => changed(selection.move(id, offset)),
    set: media => changed(selection.set(media)),
    clear: () => changed(selection.clear()),
    retry: () => changed(selection.retry()),
  }
}
