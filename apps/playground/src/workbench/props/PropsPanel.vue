<script setup lang="ts">
/**
 * Panneau des props (§ 3.2) : le média (sélecteur), puis les props par groupe (`fieldset` / `legend`), dans l'ordre
 * de la fiche. « Réinitialiser » remet toutes les valeurs par défaut et l'annonce (`role="status"`).
 */
import type { Media } from '@surge-media/client'
import { RotateCcw } from '@lucide/vue'
import { computed, ref, useId } from 'vue'
import MediaPicker from '../../data/MediaPicker.vue'
import { type ComponentDoc, editableProps, PROP_GROUPS } from '../../docs/schema'
import type { PropValues } from '../../docs/values'
import { useI18n } from '../../i18n'
import PropField from './PropField.vue'

const props = defineProps<{
  doc: ComponentDoc
  values: PropValues
  items: Media[]
  presets: readonly string[]
}>()
const mediaId = defineModel<string | null>('mediaId', { required: true })
const emit = defineEmits<{
  set: [name: string, value: unknown]
  reset: [name?: string]
}>()

const { t } = useI18n()
const titleId = useId()
const status = ref('')

const groups = computed(() => {
  const fields = editableProps(props.doc)
  return PROP_GROUPS
    .map(group => ({ group, fields: fields.filter(([, prop]) => prop.group === group) }))
    .filter(entry => entry.fields.length > 0)
})
const hasValues = computed(() => Object.keys(props.values).length > 0)

function resetAll() {
  emit('reset')
  status.value = ''
  requestAnimationFrame(() => (status.value = t('props.resetDone')))
}
</script>

<template>
  <section :aria-labelledby="titleId" class="rounded-2xl border border-border bg-surface">
    <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <h2 :id="titleId" class="text-sm font-semibold">
        {{ t('props.title') }}
      </h2>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
        :disabled="!hasValues"
        @click="resetAll"
      >
        <RotateCcw class="size-3.5" aria-hidden="true" />
        {{ t('props.reset') }}
      </button>
    </div>
    <p class="sr-only" role="status">
      {{ status }}
    </p>
    <div class="space-y-6 p-4">
      <fieldset class="space-y-3">
        <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {{ t('props.groups.media') }}
        </legend>
        <MediaPicker v-model="mediaId" :items="props.items" :kind="props.doc.kind" />
      </fieldset>
      <fieldset v-for="entry in groups" :key="entry.group" class="space-y-4">
        <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {{ t(`props.groups.${entry.group}`) }}
        </legend>
        <PropField
          v-for="[name, prop] in entry.fields"
          :key="`${props.doc.slug}:${name}`"
          :name="name"
          :prop="prop"
          :value="props.values[name]"
          :presets="props.presets"
          @update="value => emit('set', name, value)"
          @reset="emit('reset', name)"
        />
      </fieldset>
    </div>
  </section>
</template>
