<script setup lang="ts">
/**
 * Une prop dans le panneau : nom (libellé), type, contrôle, description reliée (`aria-describedby`), valeur par
 * défaut, pastille « modifiée », bouton de réinitialisation et message si la saisie est refusée (`aria-invalid`).
 * Les contrôles à plusieurs champs sont des groupes (`role="group"`) nommés par la prop.
 */
import { RotateCcw } from '@lucide/vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { computed, useId } from 'vue'
import { jsLiteral } from '../../codegen/format'
import type { PropControl, PropDoc } from '../../docs/schema'
import { defaultValue, isDefaultValue, QUERY_KINDS, validValue } from '../../docs/values'
import { useI18n } from '../../i18n'
import ArtSourcesControl from './ArtSourcesControl.vue'
import TransformControl from './TransformControl.vue'

const props = defineProps<{
  name: string
  prop: PropDoc & { control: PropControl }
  value: unknown
  /** Préréglages connus du projet (contrôles `preset` et `presets`). */
  presets: readonly string[]
  /** Valeur toujours donnée par l'atelier (`base` de la fiche), montrée sans saisie. */
  base?: unknown
}>()
const emit = defineEmits<{
  update: [value: unknown]
  reset: []
}>()

const { t, locale } = useI18n()
const id = useId()
const descriptionId = `${id}-description`
const errorId = `${id}-error`

const control = computed(() => props.prop.control)
const valid = computed(() => (props.value === undefined ? undefined : validValue(control.value, props.value)))
const invalid = computed(() => props.value !== undefined && valid.value === undefined)
const modified = computed(() => valid.value !== undefined && !isDefaultValue(props.prop, valid.value))
const describedby = computed(() => (invalid.value ? `${descriptionId} ${errorId}` : descriptionId))
const grouped = computed(() => ['choices', 'presets', 'transform', 'artSources'].includes(control.value.kind))
const fallback = computed(() => defaultValue(props.prop))

const options = computed<readonly string[]>(() => {
  const current = control.value
  if (current.kind === 'select' || current.kind === 'choices') return current.options
  if (current.kind === 'preset' || current.kind === 'presets') return props.presets
  return []
})
const queryKind = computed(() => ((valid.value ?? props.base) as { kind?: string } | undefined)?.kind ?? '')
const suggestions = computed(() => {
  const current = control.value
  return current.kind === 'text' || current.kind === 'numberList' ? current.suggestions ?? [] : []
})
const selected = computed<string[]>(() => (Array.isArray(props.value) ? props.value.map(String) : []))
const textValue = computed(() => {
  if (props.value === undefined) return ''
  return Array.isArray(props.value) ? props.value.join(', ') : String(props.value)
})

function onToggle(option: string, checked: boolean) {
  const next = checked ? [...selected.value, option] : selected.value.filter(item => item !== option)
  emit('update', next.length > 0 ? options.value.filter(item => next.includes(item)) : undefined)
}

function onNumber(raw: string) {
  emit('update', raw === '' ? undefined : /^-?\d+$/.test(raw) ? Number(raw) : raw)
}

function onNumberList(raw: string) {
  const text = raw.trim()
  if (text === '') return emit('update', undefined)
  emit('update', /^\d+(?:\s*,\s*\d+)*$/.test(text) ? text.split(',').map(Number) : raw)
}

const FIELD = 'h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-sm aria-invalid:border-destructive'
</script>

<template>
  <div
    class="min-w-0 space-y-1.5"
    :role="grouped ? 'group' : undefined"
    :aria-labelledby="grouped ? `${id}-name` : undefined"
    :aria-describedby="grouped ? describedby : undefined"
  >
    <div class="flex min-h-6 items-center gap-2">
      <component
        :is="grouped ? 'span' : 'label'"
        :id="`${id}-name`"
        :for="grouped ? undefined : id"
        class="flex items-center gap-1.5 font-mono text-sm font-medium"
      >
        {{ props.name }}
        <span v-if="modified" class="size-1.5 rounded-full bg-primary" aria-hidden="true" />
        <span v-if="modified" class="sr-only">({{ t('props.modified') }})</span>
      </component>
      <span class="ml-auto truncate font-mono text-xs text-muted-foreground">{{ props.prop.type }}</span>
      <button
        v-if="props.value !== undefined"
        type="button"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        :title="t('props.resetProp', { name: props.name })"
        @click="emit('reset')"
      >
        <RotateCcw class="size-3.5" aria-hidden="true" />
        <span class="sr-only">{{ t('props.resetProp', { name: props.name }) }}</span>
      </button>
    </div>

    <div>
      <SwitchRoot
        v-if="control.kind === 'switch'"
        :id="id"
        :model-value="valid === undefined ? Boolean(fallback) : Boolean(valid)"
        :aria-describedby="describedby"
        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-input bg-muted transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary"
        @update:model-value="value => emit('update', value)"
      >
        <SwitchThumb class="block size-4 translate-x-1 rounded-full bg-foreground transition-transform data-[state=checked]:translate-x-6 data-[state=checked]:bg-primary-foreground" />
      </SwitchRoot>

      <select
        v-else-if="control.kind === 'select' || control.kind === 'preset'"
        :id="id"
        :class="FIELD"
        :value="valid ?? ''"
        :aria-describedby="describedby"
        :aria-invalid="invalid || undefined"
        @change="emit('update', ($event.target as HTMLSelectElement).value || undefined)"
      >
        <option value="">
          {{ fallback === undefined ? t('props.defaultOption') : t('props.defaultValue', { value: String(fallback) }) }}
        </option>
        <option v-for="option in options" :key="option" :value="option">
          {{ option }}
        </option>
      </select>

      <select
        v-else-if="control.kind === 'mediaQuery'"
        :id="id"
        :class="FIELD"
        :value="queryKind"
        :aria-describedby="describedby"
        @change="emit('update', ($event.target as HTMLSelectElement).value ? { kind: ($event.target as HTMLSelectElement).value } : {})"
      >
        <option value="">
          {{ t('props.allKinds') }}
        </option>
        <option v-for="kind in QUERY_KINDS" :key="kind" :value="kind">
          {{ kind }}
        </option>
      </select>

      <input
        v-else-if="control.kind === 'number'"
        :id="id"
        type="number"
        :min="control.min"
        :max="control.max"
        :step="control.step ?? 1"
        :class="FIELD"
        :value="textValue"
        :aria-describedby="describedby"
        :aria-invalid="invalid || undefined"
        @input="onNumber(($event.target as HTMLInputElement).value)"
      >

      <input
        v-else-if="control.kind === 'text' || control.kind === 'numberList'"
        :id="id"
        type="text"
        autocomplete="off"
        spellcheck="false"
        :list="suggestions.length > 0 ? `${id}-suggestions` : undefined"
        :class="[FIELD, props.name === 'alt' ? '' : 'font-mono']"
        :value="textValue"
        :aria-describedby="describedby"
        :aria-invalid="invalid || undefined"
        @input="control.kind === 'numberList'
          ? onNumberList(($event.target as HTMLInputElement).value)
          : emit('update', ($event.target as HTMLInputElement).value)"
      >

      <div v-else-if="control.kind === 'choices' || control.kind === 'presets'" class="flex flex-wrap gap-x-4 gap-y-2">
        <label v-for="option in options" :key="option" class="inline-flex min-h-6 items-center gap-2 font-mono text-sm">
          <input
            type="checkbox"
            class="size-4 accent-(--primary)"
            :checked="selected.includes(option)"
            :aria-describedby="describedby"
            @change="onToggle(option, ($event.target as HTMLInputElement).checked)"
          >
          {{ option }}
        </label>
      </div>

      <TransformControl v-else-if="control.kind === 'transform'" :value="props.value" :describedby="describedby" @update="value => emit('update', value)" />
      <ArtSourcesControl v-else-if="control.kind === 'artSources'" :value="props.value" :describedby="describedby" @update="value => emit('update', value)" />

      <datalist v-if="suggestions.length > 0" :id="`${id}-suggestions`">
        <option v-for="suggestion in suggestions" :key="suggestion" :value="suggestion" />
      </datalist>
    </div>

    <p :id="descriptionId" class="text-xs text-muted-foreground">
      {{ props.prop.description[locale] }}
      <template v-if="fallback !== undefined && control.kind !== 'select'">
        {{ t('props.defaultValue', { value: jsLiteral(fallback) }) }}
      </template>
    </p>
    <p v-if="invalid" :id="errorId" class="text-xs font-medium text-destructive">
      {{ t('props.invalid') }}
    </p>
  </div>
</template>
