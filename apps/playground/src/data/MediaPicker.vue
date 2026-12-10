<script setup lang="ts">
/**
 * Sélecteur de média : un bouton qui montre le média choisi (vignette, nom, dimensions ou durée) et ouvre une
 * fenêtre (Reka UI) avec un filtre par nom et une grille de boutons radio (flèches du clavier, Espace). Le choix
 * s'applique aussitôt ; un clic ou Entrée sur un média ferme la fenêtre.
 */
import type { Media, MediaKind } from '@surge-media/client'
import { formatDuration } from '@surge-media/client'
import { SmThumbnail } from '@surge-media/vue'
import { Check, ChevronsUpDown, Search } from '@lucide/vue'
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { computed, ref, useId } from 'vue'
import { useI18n } from '../i18n'
import UiDialog from '../ui/UiDialog.vue'

const props = defineProps<{
  items: Media[]
  /** Genre proposé ; null : tous les genres. */
  kind: MediaKind | null
}>()
const selected = defineModel<string | null>({ required: true })

const { t, locale } = useI18n()
const open = ref(false)
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const labelId = useId()
const valueId = useId()
const searchId = useId()

const current = computed(() => props.items.find(item => item.id === selected.value) ?? null)
const filtered = computed(() => {
  const words = query.value.trim().toLowerCase()
  if (!words) return props.items
  return props.items.filter(item => `${item.title ?? ''} ${item.filename}`.toLowerCase().includes(words))
})

/** Clic ou Entrée sur un média : il devient le choix (Entrée ne coche pas un bouton radio) et la fenêtre se ferme. */
function choose(id: string) {
  selected.value = id
  open.value = false
}

function name(media: Media): string {
  return media.title ?? media.filename
}

function details(media: Media): string {
  if (media.kind === 'image' && media.width && media.height) return t('picker.dimensions', { width: media.width, height: media.height })
  if (media.duration) return t('picker.duration', { duration: formatDuration(media.duration, locale.value) })
  return media.filename
}

const kindLabel = computed(() => (props.kind === 'image' || props.kind === 'video' || props.kind === 'audio')
  ? t(`picker.kinds.${props.kind}`)
  : t('picker.kinds.any'))
</script>

<template>
  <div class="space-y-1.5">
    <span :id="labelId" class="block text-sm font-medium">{{ t('picker.label') }}</span>
    <UiDialog
      v-model:open="open"
      :title="t('picker.title')"
      :description="t('picker.description', { kind: kindLabel })"
      :close-label="t('picker.close')"
      :initial-focus="() => searchInput"
    >
      <template #trigger>
        <button
          type="button"
          class="flex w-full items-center gap-3 rounded-xl border border-input bg-surface p-2 text-left transition-colors hover:bg-muted"
          :aria-labelledby="`${labelId} ${valueId}`"
          :disabled="items.length === 0"
          @click="open = true"
        >
          <SmThumbnail v-if="current" :media="current" :size="40" alt="" class="shrink-0 overflow-hidden rounded-lg" />
          <span :id="valueId" class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{{ current ? name(current) : '—' }}</span>
            <span v-if="current" class="block truncate text-xs text-muted-foreground">{{ details(current) }}</span>
          </span>
          <ChevronsUpDown class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </template>

      <div class="space-y-4">
        <div class="space-y-1.5">
          <label :for="searchId" class="block text-sm font-medium">{{ t('picker.search') }}</label>
          <div class="relative">
            <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              :id="searchId"
              ref="searchInput"
              v-model="query"
              type="search"
              autocomplete="off"
              class="h-10 w-full rounded-lg border border-input bg-surface pr-3 pl-9 text-sm"
            >
          </div>
        </div>
        <p v-if="filtered.length === 0" role="status" class="text-sm text-muted-foreground">
          {{ t('picker.noMatch', { query }) }}
        </p>
        <RadioGroupRoot
          v-else
          v-model="selected"
          :aria-label="t('picker.title')"
          class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3"
        >
          <RadioGroupItem
            v-for="item in filtered"
            :key="item.id"
            :value="item.id"
            class="group relative flex flex-col gap-2 rounded-xl border border-border bg-surface p-2 text-left transition-colors hover:bg-muted data-[state=checked]:border-primary data-[state=checked]:bg-primary-soft"
            @click="choose(item.id)"
            @keydown.enter.prevent="choose(item.id)"
          >
            <SmThumbnail :media="item" :size="128" alt="" class="aspect-square w-full overflow-hidden rounded-lg" />
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium">{{ name(item) }}</span>
              <span class="block truncate text-xs text-muted-foreground">{{ details(item) }}</span>
            </span>
            <RadioGroupIndicator class="absolute top-3 right-3 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Check class="size-4" aria-hidden="true" />
            </RadioGroupIndicator>
          </RadioGroupItem>
        </RadioGroupRoot>
      </div>
    </UiDialog>
  </div>
</template>
