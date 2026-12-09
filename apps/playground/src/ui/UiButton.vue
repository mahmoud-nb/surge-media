<script setup lang="ts">
/**
 * Bouton (variantes typées + `cn()`, comme le core). Rendu en <button> (type="button" par défaut), en lien du
 * routeur si `to` est donné, ou en lien ordinaire si `href` est donné.
 */
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { cn } from '../lib/cn'

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost'
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm'

const props = withDefaults(defineProps<{
  variant?: ButtonVariant
  size?: ButtonSize
  type?: 'button' | 'submit' | 'reset'
  to?: RouteLocationRaw
  href?: string
  disabled?: boolean
  class?: HTMLAttributes['class']
}>(), {
  variant: 'primary',
  size: 'md',
  type: 'button',
  to: undefined,
  href: undefined,
  class: undefined,
})

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover',
  secondary: 'bg-muted text-foreground hover:bg-border',
  outline: 'border border-input bg-surface text-foreground hover:bg-muted',
  ghost: 'text-foreground hover:bg-muted',
}

const SIZES: Record<ButtonSize, string> = {
  'sm': 'h-8 gap-1.5 px-3 text-sm',
  'md': 'h-10 gap-2 px-4 text-sm',
  'lg': 'h-12 gap-2 px-6 text-base',
  'icon': 'size-10',
  'icon-sm': 'size-9',
}

const classes = computed(() => cn(
  'inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors select-none',
  'disabled:cursor-not-allowed disabled:opacity-60',
  '[&_svg]:size-4 [&_svg]:shrink-0',
  VARIANTS[props.variant],
  SIZES[props.size],
  props.class,
))
</script>

<template>
  <RouterLink v-if="to" :to="to" :class="classes">
    <slot />
  </RouterLink>
  <a v-else-if="href" :href="href" :class="classes">
    <slot />
  </a>
  <button v-else :type="type" :class="classes" :disabled="disabled">
    <slot />
  </button>
</template>
