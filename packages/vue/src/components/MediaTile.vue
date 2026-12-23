<script setup lang="ts">
/**
 * Média du navigateur (interne) : case à cocher native (choix multiple), bouton `aria-pressed` (choix simple), bouton
 * (ouverture) ou simple élément. Le nom du média nomme la case ; un bouton est nommé par le texte qu'il montre
 * (WCAG 2.5.3). Les détails que la grille ne montre pas décrivent le contrôle ; la vignette, qui les répéterait, est
 * masquée aux lecteurs d'écran.
 */
import { type BrowserLayout, type BrowserSelection, type Media, mediaDetails, mediaName, type TagRef } from '@surge-media/client'
import { computed, nextTick, useId, useSlots } from 'vue'
import { useSurgeMedia } from '../context'
import { ICON_COMPONENTS } from '../icons'
import SmThumbnail from './SmThumbnail.vue'

const props = defineProps<{
  media: Media
  selection: BrowserSelection
  selected: boolean
  layout: BrowserLayout
  size: number
  /** Sans choix possible : un clic ouvre le média. */
  interactive: boolean
  /** Bouton « Voir en grand » à côté du choix. */
  preview: boolean
  tags: boolean
}>()

const emit = defineEmits<{
  toggle: []
  open: []
}>()

/** Étiquettes écrites sur une vignette de la grille ; les autres sont comptées. */
const GRID_TAGS = 2

const { locale, t } = useSurgeMedia()
const slots = useSlots()
const detailsId = useId()
const name = computed(() => mediaName(props.media))
const details = computed(() => mediaDetails(props.media, locale.value, t).join(' · '))
const allTags = computed<readonly TagRef[]>(() => (props.tags ? props.media.tags : []))
const shownTags = computed(() => (props.layout === 'grid' ? allTags.value.slice(0, GRID_TAGS) : allTags.value))
const hiddenTags = computed(() => allTags.value.length - shownTags.value.length)
const element = computed(() => (props.selection === 'multiple' ? 'label' : props.selection === 'single' || props.interactive ? 'button' : 'div'))
/** Bouton nommé par son contenu ; un contenu donné par l'application (`item`) peut n'avoir aucun texte. */
const selfNamed = computed(() => element.value === 'button' && !slots.default)
const description = computed(() => [
  selfNamed.value && props.layout === 'list' ? '' : details.value,
  (selfNamed.value ? hiddenTags.value : allTags.value.length) > 0 ? t('browser.tagNames', { names: allTags.value.map(tag => tag.name).join(', ') }) : '',
].filter(Boolean).join('. '))
const attributes = computed(() => {
  if (element.value === 'label') return {}
  if (element.value === 'div') return { class: 'sm-browser__choice', tabindex: -1 }
  return {
    'class': 'sm-browser__choice',
    'type': 'button',
    'aria-label': selfNamed.value ? undefined : name.value,
    'aria-describedby': description.value ? detailsId : undefined,
    'aria-pressed': props.selection === 'single' ? props.selected : undefined,
    'aria-haspopup': props.selection === 'none' && props.preview ? 'dialog' as const : undefined,
    'onClick': () => (props.selection === 'single' ? emit('toggle') : emit('open')),
  }
})

/** Case à cocher : son nom et sa description disent déjà ce que montre son libellé. */
const repeated = computed(() => (element.value === 'label' ? 'true' : undefined))

/** Choix refusé (`max`) : la case, déjà cochée par le navigateur, reprend l'état réel. */
async function onChange(event: Event) {
  const input = event.target as HTMLInputElement
  emit('toggle')
  await nextTick()
  input.checked = props.selected
}
</script>

<template>
  <li class="sm-browser__item" :class="{ 'sm-browser__item--selected': props.selected }" style="position: relative; min-width: 0">
    <component :is="element" class="sm-browser__tile" v-bind="attributes">
      <input
        v-if="props.selection === 'multiple'"
        type="checkbox"
        form=""
        class="sm-browser__choice sm-browser__check"
        :checked="props.selected"
        :aria-label="name"
        :aria-describedby="detailsId"
        @change="onChange"
      >
      <span v-else-if="props.selection === 'single' && props.selected" class="sm-browser__check">
        <component :is="ICON_COMPONENTS.check" />
      </span>
      <slot :media="props.media" :selected="props.selected">
        <span class="sm-browser__thumbnail" :aria-hidden="element === 'div' ? undefined : 'true'">
          <SmThumbnail :media="props.media" :size="props.size" :fluid="props.layout === 'grid'" alt="" />
        </span>
        <span class="sm-browser__text">
          <span class="sm-browser__name">{{ name }}</span>
          <span v-if="props.layout === 'list'" class="sm-browser__details" :aria-hidden="repeated">{{ details }}</span>
          <span v-if="shownTags.length > 0" class="sm-browser__chips" :aria-hidden="repeated">
            <span v-for="tag in shownTags" :key="tag.id" class="sm-tag" :class="`sm-tag--${tag.color}`">{{ tag.name }}</span>
            <span v-if="hiddenTags > 0" class="sm-tag">+{{ hiddenTags }}</span>
          </span>
        </span>
      </slot>
    </component>
    <span :id="detailsId" hidden>{{ description }}</span>
    <button v-if="props.preview && props.selection !== 'none'" type="button" class="sm-browser__enlarge" :aria-label="t('browser.enlarge', { name })" @click="emit('open')">
      <component :is="ICON_COMPONENTS.maximize" />
    </button>
  </li>
</template>
