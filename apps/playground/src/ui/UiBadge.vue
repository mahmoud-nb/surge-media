<script setup lang="ts">
/** Pastille (version, état « Bientôt »…). Texte sur son fond doux : contrastes vérifiés (a11y:contrast). */
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { cn } from '../lib/cn'

type BadgeVariant = 'primary' | 'neutral' | 'success' | 'warning'

const props = withDefaults(defineProps<{
  variant?: BadgeVariant
  class?: HTMLAttributes['class']
}>(), {
  variant: 'neutral',
  class: undefined,
})

const VARIANTS: Record<BadgeVariant, string> = {
  primary: 'bg-primary-soft text-primary',
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
}

const classes = computed(() => cn(
  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  VARIANTS[props.variant],
  props.class,
))
</script>

<template>
  <span :class="classes"><slot /></span>
</template>
