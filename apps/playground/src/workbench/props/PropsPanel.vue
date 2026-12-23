<script setup lang="ts">
/**
 * Panneau des props (§ 3.2) : le média (sélecteur) et son scénario simulé (§ 6.3), puis les props par groupe
 * (`fieldset` / `legend`), dans l'ordre de la fiche. « Réinitialiser » remet toutes les valeurs par défaut et
 * l'annonce (`role="status"`).
 */
import type { Media } from '@surge-media/client'
import { RotateCcw } from '@lucide/vue'
import { computed, ref, useId } from 'vue'
import MediaPicker from '../../data/MediaPicker.vue'
import { type ComponentDoc, editableProps, PROP_GROUPS, REAL_SCENARIO } from '../../docs/schema'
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
const scenario = defineModel<string>('scenario', { required: true })
const emit = defineEmits<{
  set: [name: string, value: unknown]
  reset: [name?: string]
}>()

const { t, locale } = useI18n()
const titleId = useId()
const scenarioId = useId()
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
      <fieldset v-if="props.doc.media && props.doc.media.prop !== 'list'" class="space-y-3">
        <legend class="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {{ t('props.groups.media') }}
        </legend>
        <MediaPicker v-model="mediaId" :items="props.items" :kind="props.doc.media.kind === 'any' ? null : props.doc.media.kind" />
        <div v-if="props.doc.scenarios?.length" class="space-y-1.5">
          <label :for="scenarioId" class="block text-sm font-medium">{{ t('props.scenario') }}</label>
          <select
            :id="scenarioId"
            v-model="scenario"
            :aria-describedby="`${scenarioId}-description`"
            class="h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-sm"
          >
            <option :value="REAL_SCENARIO">
              {{ t('props.realData') }}
            </option>
            <option v-for="item in props.doc.scenarios" :key="item.id" :value="item.id">
              {{ item.title[locale] }}
            </option>
          </select>
          <p :id="`${scenarioId}-description`" class="text-xs text-muted-foreground">
            {{ t('props.scenarioHint') }}
          </p>
        </div>
      </fieldset>
      <p v-if="groups.length === 0" class="text-sm text-muted-foreground">
        {{ t('props.noProps') }}
      </p>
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
          :base="props.doc.base?.[name]"
          @update="value => emit('set', name, value)"
          @reset="emit('reset', name)"
        />
      </fieldset>
    </div>
  </section>
</template>
