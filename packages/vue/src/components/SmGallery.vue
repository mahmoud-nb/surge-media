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
  LIGHTBOX_LOAD_AHEAD,
  type Media,
  mediaAlt,
  type MediaListFilters,
  type ThumbnailFit,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue'
import { useMediaList } from '../composables/list'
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
/** Demande lancée par le bouton du bas, qui reste alors en place pour garder le focus. */
const pending = ref(false)
/** Rien à montrer pour l'instant : la liste se charge, ou l'application n'a pas encore donné ses médias. */
const loading = computed(() => props.media === undefined && !unavailable.value && (!listed.value || ['idle', 'loading'].includes(list.status.value)))
const error = computed(() => (listed.value && list.error.value ? errorMessage(list.error.value.code, locale.value) : null))
const busy = computed(() => pending.value || list.status.value === 'loading-more')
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

/** Demande la page suivante, puis place le focus sur le premier nouveau média, sans faire défiler la page. */
async function showNext() {
  if (busy.value) return
  const first = items.value.length
  pending.value = true
  await (list.status.value === 'error' ? list.retry() : list.loadMore())
  pending.value = false
  await nextTick()
  if (items.value.length <= first) return
  tile(first)?.focus({ preventScroll: true })
  announcement.value = countText()
}

// ─── Visionneuse ───
const opened = ref(false)
const index = ref(0)

function onOpen(media: Media, position: number) {
  index.value = position
  if (props.lightbox) opened.value = true
  emit('open', media, position)
}

// Près de la fin des médias chargés : la suite arrive pendant qu'on regarde.
watch([opened, index], ([shown, position]) => {
  if (shown && showMore.value && position >= items.value.length - LIGHTBOX_LOAD_AHEAD) void list.loadMore()
})

// Fermeture : le focus va à la vignette du dernier média vu, qui n'est pas toujours celle qui a ouvert la fenêtre.
watch(opened, async (shown) => {
  if (shown) return
  await nextTick()
  tile(index.value)?.focus()
})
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
