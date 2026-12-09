<script setup lang="ts" generic="T extends string | number">
/**
 * Choix exclusif compact : boutons radio natifs (flèches du clavier, état annoncé) dans un `fieldset` nommé.
 * Une icône seule garde son nom pour les lecteurs d'écran et en infobulle.
 */
import { type Component, useId } from 'vue'

export interface SegmentOption<V extends string | number> {
  value: V
  label: string
  icon?: Component
}

const model = defineModel<T | null>({ required: true })
defineProps<{
  options: readonly SegmentOption<T>[]
  legend: string
  /** Icônes seules (le nom reste lu et affiché en infobulle). */
  iconOnly?: boolean
}>()

const name = useId()
</script>

<template>
  <fieldset class="min-w-0">
    <legend class="sr-only">
      {{ legend }}
    </legend>
    <div class="inline-flex rounded-lg border border-border bg-muted p-0.5">
      <label v-for="option in options" :key="option.value" :title="iconOnly ? option.label : undefined" class="relative cursor-pointer">
        <input v-model="model" type="radio" :name="name" :value="option.value" class="peer sr-only">
        <span
          class="flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground peer-checked:border-input peer-checked:bg-surface peer-checked:text-foreground peer-checked:shadow-xs peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring forced-colors:peer-checked:bg-[Highlight] forced-colors:peer-checked:text-[HighlightText]"
        >
          <component :is="option.icon" v-if="option.icon" class="size-4" aria-hidden="true" />
          <span :class="iconOnly && option.icon ? 'sr-only' : undefined">{{ option.label }}</span>
        </span>
      </label>
    </div>
  </fieldset>
</template>
