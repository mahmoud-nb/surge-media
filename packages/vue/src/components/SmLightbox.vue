<script setup lang="ts">
/**
 * Visionneuse plein écran : un média à la fois (image adaptée à l'écran, vidéo ou son), boutons Précédent, Suivant et
 * Fermer, flèches du clavier (laissées au lecteur quand il a le focus), glissement du doigt. Position et nom
 * annoncés à chaque changement ; l'image voisine est chargée d'avance ; changer de média ou fermer arrête la lecture. Fenêtre
 * `<dialog>` native : Échap ferme, le reste de la page est inactif. Logique dans le client (`ui/gallery`, `ui/dialog`).
 */
import {
  clampIndex,
  LIGHTBOX_LAYOUT_STYLE,
  LIGHTBOX_STAGE_STYLE,
  LIGHTBOX_STYLE,
  lightboxFrameStyle,
  lightboxKeyStep,
  lightboxSizes,
  type Media,
  mediaAlt,
  mediaName,
  preloadLightboxImage,
  VISUALLY_HIDDEN,
  watchSwipe,
} from '@surge-media/client'
import { computed, type CSSProperties, ref, watch } from 'vue'
import { useModalDialog } from '../composables/dialog'
import { useDisplaySettings, useSurgeMedia } from '../context'
import { IconChevronLeft, IconChevronRight, IconX } from '../icons'
import SmMedia from './SmMedia.vue'

const props = defineProps<{
  media: readonly Media[]
  /** Nombre total de médias, si `media` n'en contient encore qu'une partie (« 3 sur 312 »). */
  total?: number
}>()

/** Fenêtre ouverte. */
const open = defineModel<boolean>('open', { default: false })
/** Place du média affiché dans `media` (0 pour le premier). */
const index = defineModel<number>('index', { default: 0 })

const { t } = useSurgeMedia()
const display = useDisplaySettings()
const dialog = ref<HTMLDialogElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const announcement = ref('')

const position = computed(() => clampIndex(index.value, props.media.length))
const current = computed<Media | undefined>(() => props.media[position.value])
const count = computed(() => Math.max(props.total ?? 0, props.media.length))
const visible = computed(() => open.value && current.value !== undefined)
useModalDialog(dialog, visible)

const frame = computed<CSSProperties>(() => (current.value ? lightboxFrameStyle(current.value) : {}))
/** Propriétés propres au genre : image chargée tout de suite, à la taille de l'écran ; vidéo et son nommés par leur lecteur. */
const mediaProps = computed(() => (current.value?.kind === 'image'
  ? { alt: mediaAlt(current.value), priority: true, sizes: lightboxSizes(current.value), style: { width: '100%' } }
  : {}))

function move(step: -1 | 0 | 1) {
  const next = clampIndex(position.value + step, props.media.length)
  if (next === position.value) return
  index.value = next
  // Le sens de la marche : l'image suivante a toutes les chances d'être demandée.
  preloadLightboxImage(props.media[next + step], display.value)
}

function onKeydown(event: KeyboardEvent) {
  const step = lightboxKeyStep(event)
  if (step === 0) return
  event.preventDefault()
  move(step)
}

watch(stage, (element, _previous, onCleanup) => {
  if (element) onCleanup(watchSwipe(element, move))
}, { flush: 'post' })

// À l'ouverture, la fenêtre est annoncée avec son nom ; ensuite, chaque changement l'est par la zone d'état.
watch([visible, () => current.value?.id], ([shown], [wasShown]) => {
  announcement.value = shown && wasShown && current.value
    ? t('lightbox.announce', { index: position.value + 1, total: count.value, name: mediaName(current.value) })
    : ''
  if (shown && !wasShown) preloadLightboxImage(props.media[position.value + 1], display.value)
})
</script>

<template>
  <dialog
    ref="dialog"
    class="sm-lightbox"
    :aria-label="visible && current ? mediaName(current) : undefined"
    :style="LIGHTBOX_STYLE"
    @cancel.self.prevent="open = false"
    @close.self="open = false"
    @keydown="onKeydown"
  >
    <div v-if="visible && current" class="sm-lightbox__layout" :style="LIGHTBOX_LAYOUT_STYLE">
      <button type="button" class="sm-lightbox__button" :aria-label="t('lightbox.close')" style="grid-area: close" @click="open = false">
        <IconX :size="24" />
      </button>
      <p class="sm-lightbox__position" style="grid-area: position">
        {{ t('lightbox.position', { index: position + 1, total: count }) }}
      </p>
      <button
        v-if="count > 1"
        type="button"
        class="sm-lightbox__button"
        :aria-label="t('lightbox.previous')"
        :aria-disabled="position === 0 ? 'true' : undefined"
        style="grid-area: previous"
        @click="move(-1)"
      >
        <IconChevronLeft :size="28" />
      </button>
      <div ref="stage" class="sm-lightbox__stage" :style="LIGHTBOX_STAGE_STYLE">
        <div :key="current.id" class="sm-lightbox__frame" :style="frame">
          <SmMedia :media="current" v-bind="mediaProps" />
        </div>
      </div>
      <button
        v-if="count > 1"
        type="button"
        class="sm-lightbox__button"
        :aria-label="t('lightbox.next')"
        :aria-disabled="position === props.media.length - 1 ? 'true' : undefined"
        style="grid-area: next"
        @click="move(1)"
      >
        <IconChevronRight :size="28" />
      </button>
      <p v-if="current.title" class="sm-lightbox__caption" style="grid-area: caption">
        {{ current.title }}
      </p>
      <span role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>
    </div>
  </dialog>
</template>
