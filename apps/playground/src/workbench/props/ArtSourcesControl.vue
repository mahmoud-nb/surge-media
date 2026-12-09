<script setup lang="ts">
/**
 * Lignes `sources` d'un `<picture>` : une media query et un rapport par cadrage, du plus spécifique au plus général.
 * Ajouter une ligne place le focus sur sa media query ; retirer une ligne le rend au bouton « Ajouter ».
 */
import { Plus, Trash2 } from '@lucide/vue'
import { computed, nextTick, ref, useId } from 'vue'
import { withoutKey } from '../../docs/values'
import { useI18n } from '../../i18n'

interface Row {
  media?: unknown
  aspect?: unknown
  [key: string]: unknown
}

const props = defineProps<{
  value: unknown
  describedby: string
}>()
const emit = defineEmits<{ update: [value: unknown] }>()

const { t } = useI18n()
const base = useId()
const addButton = ref<HTMLButtonElement | null>(null)
const rows = computed<Row[]>(() => (Array.isArray(props.value) ? props.value as Row[] : []))
const MEDIA_SUGGESTIONS = ['(max-width: 640px)', '(max-width: 960px)', '(orientation: portrait)']
const ASPECT_SUGGESTIONS = ['1', '4/3', '3/4', '16/9']
const FIELD = 'h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-sm'

function emitRows(next: Row[]) {
  emit('update', next.length > 0 ? next : undefined)
}

function patch(index: number, key: 'media' | 'aspect', raw: string) {
  emitRows(rows.value.map((row, position) => {
    if (position !== index) return row
    return raw === '' ? withoutKey(row, key) : { ...row, [key]: raw }
  }))
}

async function add() {
  emitRows([...rows.value, { media: MEDIA_SUGGESTIONS[0], aspect: '1' }])
  await nextTick()
  document.getElementById(`${base}-${rows.value.length - 1}-media`)?.focus()
}

function remove(index: number) {
  emitRows(rows.value.filter((_, position) => position !== index))
  addButton.value?.focus()
}
</script>

<template>
  <div class="space-y-3">
    <p v-if="rows.length === 0" class="text-xs text-muted-foreground">
      {{ t('props.sources.empty') }}
    </p>
    <fieldset v-for="(row, index) in rows" :key="index" class="rounded-lg border border-border p-3">
      <legend class="px-1 text-xs font-medium">
        {{ t('props.sources.row', { index: index + 1 }) }}
      </legend>
      <div class="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-end gap-2">
        <div class="min-w-0 space-y-1">
          <label :for="`${base}-${index}-media`" class="block text-xs">{{ t('props.sources.media') }}</label>
          <input
            :id="`${base}-${index}-media`"
            type="text"
            autocomplete="off"
            spellcheck="false"
            :list="`${base}-media-list`"
            :class="[FIELD, 'font-mono']"
            :value="typeof row.media === 'string' ? row.media : ''"
            :aria-describedby="props.describedby"
            @input="patch(index, 'media', ($event.target as HTMLInputElement).value.trim())"
          >
        </div>
        <div class="space-y-1">
          <label :for="`${base}-${index}-aspect`" class="block text-xs">{{ t('props.sources.aspect') }}</label>
          <input
            :id="`${base}-${index}-aspect`"
            type="text"
            autocomplete="off"
            spellcheck="false"
            :list="`${base}-aspect-list`"
            :class="[FIELD, 'font-mono']"
            :value="row.aspect === undefined ? '' : String(row.aspect)"
            :aria-describedby="props.describedby"
            @input="patch(index, 'aspect', ($event.target as HTMLInputElement).value.trim())"
          >
        </div>
        <button
          type="button"
          class="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          @click="remove(index)"
        >
          <Trash2 class="size-4" aria-hidden="true" />
          <span class="sr-only">{{ t('props.sources.remove', { index: index + 1 }) }}</span>
        </button>
      </div>
    </fieldset>
    <button
      ref="addButton"
      type="button"
      class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-muted"
      :disabled="rows.length >= 4"
      @click="add"
    >
      <Plus class="size-3.5" aria-hidden="true" />
      {{ t('props.sources.add') }}
    </button>
    <datalist :id="`${base}-media-list`">
      <option v-for="query in MEDIA_SUGGESTIONS" :key="query" :value="query" />
    </datalist>
    <datalist :id="`${base}-aspect-list`">
      <option v-for="aspect in ASPECT_SUGGESTIONS" :key="aspect" :value="aspect" />
    </datalist>
  </div>
</template>
