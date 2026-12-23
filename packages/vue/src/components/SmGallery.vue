<script setup lang="ts">
/**
 * Galerie : grille régulière de vignettes, avec une visionneuse. Deux sources : `media`, des objets fournis par
 * l'application (recommandé : rendu serveur, aucune clé à exposer), ou `query`, une liste lue par le client dans le
 * navigateur, page par page (« Afficher plus de médias »). `role="list"` : Safari oublie le rôle d'une liste sans puces.
 * Logique dans le client (`ui/gallery`, `browse/media-list`).
 */
import {
  errorMessage,
  GALLERY_BUTTON_STYLE,
  galleryListStyle,
  type Media,
  mediaAlt,
  type MediaListFilters,
  type ThumbnailFit,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, getCurrentInstance, ref } from 'vue'
import { useMediaList } from '../composables/list'
import { useLightbox, useNextPage } from '../composables/paging'
import { useSurgeMedia } from '../context'
import SmLightbox from './SmLightbox.vue'
import SmThumbnail from './SmThumbnail.vue'

const props = withDefaults(defineProps<{
  /** Médias à montrer, lus par l'application. */
  media?: readonly Media[]
  /** Ou filtres d'une liste lue par le client (`{}` : tous les médias que l'identifiant permet de lister). */
  query?: MediaListFilters
  /** Médias par page de la liste lue par le client (100 au plus). */
  pageSize?: number
  /** Un clic ouvre la visionneuse ; faux : seulement l'événement `open`. */
  lightbox?: boolean
  /** Largeur minimale d'une colonne, en pixels CSS. */
  size?: number
  /** Images recadrées en carré (`cover`) ou montrées entières (`contain`). */
  fit?: ThumbnailFit
  /** Titre écrit sous chaque vignette (rien pour un média sans titre). */
  captions?: boolean
  /** Nom de la liste, pour les lecteurs d'écran. */
  label?: string
}>(), {
  media: undefined,
  query: undefined,
  pageSize: 24,
  lightbox: true,
  size: 240,
  fit: 'cover',
  label: undefined,
})

const emit = defineEmits<{
  /** Vignette activée : le média et sa place dans la galerie. */
  open: [media: Media, index: number]
}>()

const { client, locale, t } = useSurgeMedia()
const instance = getCurrentInstance()
/** Sans visionneuse ni écouteur de `open`, une vignette ne fait rien : pas de bouton. */
const interactive = computed(() => props.lightbox || Boolean(instance?.vnode.props?.onOpen))

// ─── Médias : ceux de l'application, sinon la liste du client ───
const listed = computed(() => props.media === undefined && props.query !== undefined)
const list = useMediaList({ query: () => props.query, pageSize: props.pageSize, enabled: listed })
const items = computed<readonly Media[]>(() => props.media ?? list.items.value)
const total = computed(() => (listed.value ? list.total.value ?? undefined : undefined))
const unavailable = computed(() => listed.value && !client)
/** Rien à montrer pour l'instant : la liste se charge, ou l'application n'a pas encore donné ses médias. */
const loading = computed(() => props.media === undefined && !unavailable.value && (!listed.value || ['idle', 'loading'].includes(list.status.value)))
const error = computed(() => (listed.value && list.error.value ? errorMessage(list.error.value.code, locale.value) : null))
const showMore = computed(() => listed.value && list.hasMore.value && items.value.length > 0)

// ─── Page suivante ───
const root = ref<HTMLElement | null>(null)
const announcement = ref('')

function countText(): string {
  return total.value === undefined
    ? t('gallery.count', { shown: items.value.length })
    : t('gallery.countOf', { shown: items.value.length, total: total.value })
}

function tile(index: number): HTMLElement | null {
  const item = root.value?.querySelectorAll<HTMLElement>('.sm-gallery__item')[index]
  return item?.querySelector<HTMLElement>('.sm-gallery__open') ?? item ?? null
}

const { pending, busy, showNext } = useNextPage(list, tile, () => {
  announcement.value = countText()
})

// ─── Visionneuse ───
const { opened, index, view } = useLightbox({
  items,
  loadMore: () => {
    if (showMore.value) void list.loadMore()
  },
  focusItem: position => tile(position)?.focus(),
})

function onOpen(media: Media, position: number) {
  if (props.lightbox) view(position)
  emit('open', media, position)
}
</script>

<template>
  <div ref="root" class="sm-gallery">
    <p v-if="unavailable" class="sm-gallery__state">
      {{ t('gallery.unavailable') }}
    </p>
    <p v-else-if="loading && items.length === 0 && !pending" class="sm-gallery__state" role="status">
      {{ t('gallery.loading') }}
    </p>
    <slot v-else-if="items.length === 0 && !error && !pending" name="empty">
      <p class="sm-gallery__state">
        {{ t('gallery.empty') }}
      </p>
    </slot>

    <ul v-if="items.length > 0" class="sm-gallery__list" role="list" :aria-label="props.label" :style="galleryListStyle(props.size)">
      <li v-for="(item, position) in items" :key="item.id" class="sm-gallery__item" :tabindex="interactive ? undefined : -1" style="min-width: 0">
        <button
          v-if="interactive"
          type="button"
          class="sm-gallery__open"
          :aria-haspopup="props.lightbox ? 'dialog' : undefined"
          :style="GALLERY_BUTTON_STYLE"
          @click="onOpen(item, position)"
        >
          <SmThumbnail :media="item" :size="props.size" :fit="props.fit" :alt="mediaAlt(item)" fluid />
        </button>
        <SmThumbnail v-else :media="item" :size="props.size" :fit="props.fit" :alt="mediaAlt(item)" fluid />
        <p v-if="props.captions && item.title" class="sm-gallery__caption">
          {{ item.title }}
        </p>
      </li>
    </ul>

    <div v-if="error || showMore || pending" class="sm-gallery__footer">
      <p v-if="error" class="sm-gallery__error" role="alert">
        {{ error }}
      </p>
      <p v-if="showMore" class="sm-gallery__state">
        {{ countText() }}
      </p>
      <button type="button" class="sm-gallery__button" :aria-disabled="busy ? 'true' : undefined" @click="showNext">
        {{ busy ? t('gallery.loading') : error ? t('gallery.retry') : t('gallery.more') }}
      </button>
    </div>
    <span v-if="listed" role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>

    <SmLightbox v-if="props.lightbox" v-model:open="opened" v-model:index="index" :media="items" :total="total" />
  </div>
</template>
