<script setup lang="ts">
/**
 * Choix du thème (système / clair / sombre) : groupe de boutons radio natifs (flèches du clavier, état annoncé),
 * comme dans l'administration du core.
 */
import { Monitor, Moon, Sun } from '@lucide/vue'
import { useId } from 'vue'
import { useI18n } from '../i18n'
import { theme } from '../preferences'

const { t } = useI18n()
const name = useId()

const OPTIONS = [
  { value: 'system', icon: Monitor, label: 'theme.system' },
  { value: 'light', icon: Sun, label: 'theme.light' },
  { value: 'dark', icon: Moon, label: 'theme.dark' },
] as const
</script>

<template>
  <fieldset>
    <legend class="sr-only">
      {{ t('theme.label') }}
    </legend>
    <div class="inline-flex rounded-lg border border-border bg-muted p-0.5">
      <label v-for="option in OPTIONS" :key="option.value" :title="t(option.label)" class="relative cursor-pointer">
        <input v-model="theme" type="radio" :name="name" :value="option.value" class="peer sr-only">
        <span
          class="flex size-8 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:text-foreground peer-checked:border-input peer-checked:bg-surface peer-checked:text-foreground peer-checked:shadow-xs peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring forced-colors:peer-checked:bg-[Highlight] forced-colors:peer-checked:text-[HighlightText]"
        >
          <component :is="option.icon" class="size-4" aria-hidden="true" />
        </span>
        <span class="sr-only">{{ t(option.label) }}</span>
      </label>
    </div>
  </fieldset>
</template>
