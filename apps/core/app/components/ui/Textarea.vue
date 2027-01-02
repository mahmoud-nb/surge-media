<script setup lang="ts">
/**
 * Zone de texte — <UiTextarea v-model="…">, mêmes usages que <UiInput> : à placer dans <UiFormField>, qui fournit le
 * libellé, l'aide et l'erreur. Les attributs (id, rows, aria-describedby…) sont transmis à <textarea>.
 */
import type { HTMLAttributes } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  /** Valeur refusée : bordure d'erreur et aria-invalid. */
  invalid?: boolean
  class?: HTMLAttributes['class']
}>()

const model = defineModel<string>({ default: '' })
</script>

<template>
  <textarea
    v-model="model"
    v-bind="$attrs"
    :aria-invalid="invalid || undefined"
    :class="cn(
      'block w-full min-w-0 rounded-lg border border-input bg-surface px-3 py-2 text-base text-foreground shadow-xs transition-colors sm:text-sm',
      'placeholder:text-muted-foreground',
      'focus-visible:border-ring',
      'disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60',
      'aria-invalid:border-destructive aria-invalid:border-2',
      props.class,
    )"
  />
</template>
