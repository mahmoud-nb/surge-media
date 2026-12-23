<script setup lang="ts">
/**
 * Vignette carrée d'un média (galeries, sélecteurs) : image recadrée sur son point d'intérêt (ou entière), affiche d'une
 * vidéo ou pochette d'un son (avec une pastille : lecture, ondes), sinon icône du genre ; durée d'une vidéo ou
 * d'un son (visible, et en toutes lettres pour les lecteurs d'écran) ; état du traitement (en attente, en cours,
 * échec). Toute la logique est dans le client (`thumbnailSource`, `kindIcon`, `thumbnailBadge`, styles en ligne).
 */
import {
  formatClock,
  formatDuration,
  kindIcon,
  kindLabelKey,
  type Media,
  type PlaceholderMode,
  placeholderStyle,
  processingVisible,
  resolvePlaceholderMode,
  thumbnailBadge,
  type ThumbnailFit,
  thumbnailFrameStyle,
  thumbnailIconSizes,
  thumbnailImageStyle,
  thumbnailSource,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, type CSSProperties, ref } from 'vue'
import { useViewSignal } from '../composables/analytics'
import { usePlaceholder } from '../composables/image'
import { useDisplaySettings, useSurgeMedia } from '../context'
import { ICON_COMPONENTS } from '../icons'
import SmProcessingStatus from './SmProcessingStatus.vue'

const props = withDefaults(defineProps<{
  media: Media
  /** Côté de la vignette, en pixels CSS (avec `fluid` : sa largeur minimale). */
  size?: number
  /** Toute la largeur du conteneur, par exemple une case de grille, au lieu d'une taille fixe. */
  fluid?: boolean
  /** Image recadrée pour remplir la vignette (`cover`) ou montrée entière (`contain`). */
  fit?: ThumbnailFit
  /** Texte alternatif (sinon celui du média ; vide si le contexte nomme déjà le média). */
  alt?: string
  loading?: 'lazy' | 'eager'
  /** Aperçu pendant le chargement : `color` (défaut), `thumbhash`, `none` ; sinon le réglage global. */
  placeholder?: PlaceholderMode
}>(), {
  size: 160,
  fit: 'cover',
  alt: undefined,
  loading: 'lazy',
  placeholder: undefined,
})

const { locale, t } = useSurgeMedia()
const display = useDisplaySettings()
const failed = ref(false)
const element = ref<HTMLImageElement | null>(null)
const frameElement = ref<HTMLElement | null>(null)
// Vue de la vignette, image ou icône du genre.
useViewSignal(() => props.media.id, frameElement)

const hasImage = computed(() => Boolean(props.media.urlTemplate) && !failed.value)
const set = computed(() => thumbnailSource(props.media, props.size, display.value, { fit: props.fit, fluid: props.fluid, lazy: props.loading === 'lazy' }))
const frame = computed<CSSProperties>(() => thumbnailFrameStyle(props.size, props.fluid))
const imageStyle = computed<CSSProperties>(() => thumbnailImageStyle(props.media, props.fit))
const iconSizes = computed(() => thumbnailIconSizes(props.size))
const icon = computed(() => ICON_COMPONENTS[kindIcon(props.media.kind)])
const kindLabel = computed(() => t(kindLabelKey(props.media.kind)))
const badge = computed(() => {
  const name = thumbnailBadge(props.media.kind)
  return name ? ICON_COMPONENTS[name] : null
})
const alt = computed(() => props.alt ?? props.media.altText ?? '')
const showStatus = computed(() => processingVisible(props.media.processing))
/** Petite vignette sans image : l'icône de l'état prend la place de celle du genre (elles se chevaucheraient). */
const statusOnly = computed(() => showStatus.value && !hasImage.value && props.size < 64)
// Vignette carrée recadrée sur le point d'intérêt : la ThumbHash l'est de la même façon (rapport 1).
const placeholder = usePlaceholder(
  () => placeholderStyle(props.media, resolvePlaceholderMode(props.placeholder, display.value.placeholder), { aspect: 1 }),
  element,
  () => `${props.media.id}:${props.media.version}`,
)
</script>

<template>
  <span ref="frameElement" class="sm-thumbnail" :class="`sm-thumbnail--${props.media.kind}`" :style="frame">
    <img
      v-if="hasImage"
      ref="element"
      class="sm-thumbnail__image"
      :src="set.src"
      :srcset="set.srcset"
      :sizes="set.srcset ? set.sizes : undefined"
      :width="props.size"
      :height="props.size"
      :alt="alt"
      :loading="props.loading"
      decoding="async"
      :style="[imageStyle, placeholder.style.value]"
      @load="placeholder.markLoaded()"
      @error="failed = true"
    >
    <span v-else class="sm-thumbnail__placeholder" role="img" :aria-label="alt || kindLabel">
      <component :is="icon" v-if="!statusOnly" :size="iconSizes.kind" />
    </span>
    <span v-if="badge && hasImage" class="sm-thumbnail__play" aria-hidden="true">
      <component :is="badge" :size="iconSizes.play" />
    </span>
    <template v-if="props.media.duration">
      <span class="sm-thumbnail__duration" aria-hidden="true">{{ formatClock(props.media.duration) }}</span>
      <span :style="VISUALLY_HIDDEN">{{ t('thumbnail.duration', { duration: formatDuration(props.media.duration, locale) }) }}</span>
    </template>
    <SmProcessingStatus v-if="showStatus" :class="{ 'sm-thumbnail__status': !statusOnly }" :processing="props.media.processing" compact :live="false" />
  </span>
</template>
