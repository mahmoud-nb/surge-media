import type { Media } from '@surge-media/client'
import { computed, ref, watch, type Ref } from 'vue'

/** Média choisi dans une liste : le premier qui convient au départ (ou le premier), gardé tant qu'il existe. */
export function useSelection(items: () => Media[], prefer: (media: Media) => boolean = () => true) {
  const selectedId: Ref<string | null> = ref(null)
  watch(items, (list) => {
    if (!list.some(item => item.id === selectedId.value)) selectedId.value = (list.find(prefer) ?? list[0])?.id ?? null
  }, { immediate: true })
  const media = computed(() => items().find(item => item.id === selectedId.value) ?? null)
  return { selectedId, media }
}
