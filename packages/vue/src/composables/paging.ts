import { LIGHTBOX_LOAD_AHEAD, type Media } from '@surge-media/client'
import { computed, type ComputedRef, nextTick, type Ref, ref, watch } from 'vue'
import type { UseMediaListResult } from './list'

export interface UseNextPageResult {
  /** Demande lancée par le bouton, qui reste alors en place pour garder le focus. */
  pending: Ref<boolean>
  busy: ComputedRef<boolean>
  showNext: () => Promise<void>
}

/**
 * Bouton du bas d'une liste paginée : demande la page suivante (ou refait la demande refusée), place le focus sur le premier
 * nouveau média sans faire défiler la page, puis appelle `onShown`.
 */
export function useNextPage(
  list: Pick<UseMediaListResult, 'items' | 'status' | 'retry' | 'loadMore'>,
  tile: (index: number) => HTMLElement | null | undefined,
  onShown: () => void,
): UseNextPageResult {
  const pending = ref(false)
  const busy = computed(() => pending.value || list.status.value === 'loading-more')

  async function showNext() {
    if (busy.value) return
    const first = list.items.value.length
    pending.value = true
    await (list.status.value === 'error' ? list.retry() : list.loadMore())
    pending.value = false
    await nextTick()
    if (list.items.value.length <= first) return
    tile(first)?.focus({ preventScroll: true })
    onShown()
  }

  return { pending, busy, showNext }
}

export interface UseLightboxResult {
  opened: Ref<boolean>
  index: Ref<number>
  view: (index: number) => void
}

/**
 * Visionneuse d'une liste : près de la fin des médias chargés, la suite est demandée pendant qu'on regarde ; à la
 * fermeture, le focus va au dernier média vu, qui n'est pas toujours celui qui a ouvert la fenêtre.
 */
export function useLightbox(options: { items: Readonly<Ref<readonly Media[]>>, loadMore: () => void, focusItem: (index: number) => void }): UseLightboxResult {
  const opened = ref(false)
  const index = ref(0)
  watch([opened, index], ([shown, position]) => {
    if (shown && position >= options.items.value.length - LIGHTBOX_LOAD_AHEAD) options.loadMore()
  })
  watch(opened, async (shown) => {
    if (shown) return
    await nextTick()
    options.focusItem(index.value)
  })
  return {
    opened,
    index,
    view(position) {
      index.value = position
      opened.value = true
    },
  }
}
