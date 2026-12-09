<script setup lang="ts">
/** Objet `transform` : qualité, rotation, miroir, fond ; un champ vide retire le paramètre. */
import { computed, useId } from 'vue'
import { withoutKey } from '../../docs/values'
import { useI18n } from '../../i18n'

const props = defineProps<{
  value: unknown
  describedby: string
}>()
const emit = defineEmits<{ update: [value: unknown] }>()

const { t } = useI18n()
const base = useId()
const current = computed<Record<string, unknown>>(() => (typeof props.value === 'object' && props.value !== null && !Array.isArray(props.value) ? props.value as Record<string, unknown> : {}))

function patch(key: string, value: unknown) {
  const next = value === undefined || value === '' ? withoutKey(current.value, key) : { ...current.value, [key]: value }
  emit('update', Object.keys(next).length > 0 ? next : undefined)
}

function numberOrRaw(raw: string): unknown {
  return /^\d+$/.test(raw) ? Number(raw) : raw
}

const FIELD = 'h-9 w-full rounded-lg border border-input bg-surface px-2.5 text-sm'
</script>

<template>
  <div class="grid grid-cols-2 gap-3">
    <div class="space-y-1">
      <label :for="`${base}-quality`" class="block text-xs font-medium">{{ t('props.transform.quality') }}</label>
      <input
        :id="`${base}-quality`"
        type="number"
        min="1"
        max="100"
        :class="FIELD"
        :value="current.quality ?? ''"
        :aria-describedby="props.describedby"
        @input="patch('quality', numberOrRaw(($event.target as HTMLInputElement).value))"
      >
    </div>
    <div class="space-y-1">
      <label :for="`${base}-rotate`" class="block text-xs font-medium">{{ t('props.transform.rotate') }}</label>
      <select
        :id="`${base}-rotate`"
        :class="FIELD"
        :value="current.rotate ?? ''"
        :aria-describedby="props.describedby"
        @change="patch('rotate', numberOrRaw(($event.target as HTMLSelectElement).value))"
      >
        <option value="">
          {{ t('props.defaultOption') }}
        </option>
        <option v-for="angle in [90, 180, 270]" :key="angle" :value="angle">
          {{ angle }}°
        </option>
      </select>
    </div>
    <div class="space-y-1">
      <label :for="`${base}-flip`" class="block text-xs font-medium">{{ t('props.transform.flip') }}</label>
      <select
        :id="`${base}-flip`"
        :class="FIELD"
        :value="current.flip ?? ''"
        :aria-describedby="props.describedby"
        @change="patch('flip', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">
          {{ t('props.defaultOption') }}
        </option>
        <option v-for="flip in (['h', 'v', 'hv'] as const)" :key="flip" :value="flip">
          {{ t(`props.transform.flips.${flip}`) }}
        </option>
      </select>
    </div>
    <div class="space-y-1">
      <label :for="`${base}-background`" class="block text-xs font-medium">{{ t('props.transform.background') }}</label>
      <input
        :id="`${base}-background`"
        type="text"
        maxlength="6"
        autocomplete="off"
        spellcheck="false"
        :class="[FIELD, 'font-mono']"
        :value="current.background ?? ''"
        :aria-describedby="props.describedby"
        @input="patch('background', ($event.target as HTMLInputElement).value.trim())"
      >
    </div>
  </div>
</template>
