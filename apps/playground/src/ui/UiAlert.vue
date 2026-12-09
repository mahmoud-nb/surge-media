<script setup lang="ts">
/**
 * Message en ligne. `live` : `role="alert"` pour une erreur, `role="status"` pour une information annoncée ;
 * sans `live`, simple bloc (message présent dès l'affichage de la page).
 */
import { CircleAlert, Info } from '@lucide/vue'
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { cn } from '../lib/cn'

const props = withDefaults(defineProps<{
  variant?: 'info' | 'error' | 'warning'
  live?: boolean
  class?: HTMLAttributes['class']
}>(), {
  variant: 'info',
  class: undefined,
})

const VARIANTS = {
  info: 'border-border bg-surface text-foreground',
  error: 'border-destructive/40 bg-destructive-soft text-foreground',
  warning: 'border-warning/40 bg-warning-soft text-foreground',
} as const

const role = computed(() => (props.live ? (props.variant === 'error' ? 'alert' : 'status') : undefined))
</script>

<template>
  <div :role="role" :class="cn('flex gap-3 rounded-xl border p-4 text-sm', VARIANTS[props.variant], props.class)">
    <component
      :is="props.variant === 'info' ? Info : CircleAlert"
      :class="cn('mt-0.5 size-4 shrink-0', props.variant === 'error' ? 'text-destructive' : props.variant === 'warning' ? 'text-warning' : 'text-primary')"
      aria-hidden="true"
    />
    <div class="min-w-0 flex-1 space-y-2">
      <slot />
    </div>
  </div>
</template>
