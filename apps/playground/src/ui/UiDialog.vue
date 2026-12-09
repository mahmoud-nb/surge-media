<script setup lang="ts">
/**
 * Fenêtre modale (Reka UI : focus piégé, Échap, retour du focus au déclencheur, `aria-modal`, titre et
 * description reliés). `side` : panneau latéral (menu mobile) plutôt que fenêtre centrée. `initialFocus` : élément
 * qui reçoit le focus à l'ouverture (par défaut, le premier élément focalisable, le bouton Fermer).
 */
import { X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, VisuallyHidden } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { cn } from '../lib/cn'

const open = defineModel<boolean>('open', { default: false })

const props = withDefaults(defineProps<{
  title: string
  description?: string
  /** Titre lu par les lecteurs d'écran seulement. */
  hideTitle?: boolean
  closeLabel: string
  side?: 'center' | 'left'
  initialFocus?: () => HTMLElement | null | undefined
  class?: HTMLAttributes['class']
}>(), {
  description: undefined,
  side: 'center',
  initialFocus: undefined,
  class: undefined,
})

function onOpenAutoFocus(event: Event) {
  const target = props.initialFocus?.()
  if (!target) return
  event.preventDefault()
  target.focus()
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <slot name="trigger" />
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-black/50" />
      <DialogContent
        :class="cn(
          'fixed z-50 flex flex-col border border-border bg-surface text-foreground shadow-raised',
          props.side === 'left'
            ? 'inset-y-0 left-0 w-[min(20rem,85vw)] border-y-0 border-l-0'
            : 'top-1/2 left-1/2 max-h-[min(40rem,90dvh)] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl',
          props.class,
        )"
        @open-auto-focus="onOpenAutoFocus"
      >
        <div :class="cn('flex items-start gap-4 border-b border-border px-5 py-4', props.hideTitle && 'border-b-0 pb-0')">
          <div class="min-w-0 flex-1">
            <VisuallyHidden v-if="props.hideTitle" as-child>
              <DialogTitle>{{ props.title }}</DialogTitle>
            </VisuallyHidden>
            <DialogTitle v-else class="text-base font-semibold">
              {{ props.title }}
            </DialogTitle>
            <DialogDescription v-if="props.description" class="mt-1 text-sm text-muted-foreground">
              {{ props.description }}
            </DialogDescription>
          </div>
          <DialogClose
            class="-mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X class="size-4" aria-hidden="true" />
            <span class="sr-only">{{ props.closeLabel }}</span>
          </DialogClose>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <slot />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
