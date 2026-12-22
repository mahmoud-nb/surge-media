<script setup lang="ts">
/**
 * Vidéo d'un média SurgeMedia dans le lecteur natif du navigateur (commandes accessibles) : `<source>` dans
 * l'ordre de préférence du serveur (AV1, H.264, original), affiche dimensionnée, sous-titres `<track>`,
 * aucune lecture automatique (sauf mode `ambient`, muet, avec un bouton pause : WCAG 2.2.2). Suit le
 * traitement d'une vidéo en préparation ; sans source lisible, affiche l'état et un lien vers l'original ;
 * une vidéo retenue par le serveur (503 `PROCESSING_PENDING`) est réessayée après `Retry-After`. La
 * logique sans framework est dans le client (`videoPoster`, `heldVideoDelay`, styles en ligne…).
 *
 * Streaming adaptatif (`media.streaming`, phase D4 du serveur) : sa liste principale en premier `<source>`, lue
 * nativement par Safari, iOS, Android, Chrome et Edge récents (les autres navigateurs passent aux sources
 * suivantes) ; sans lecture native, hls.js est chargé à la demande et prend le lecteur ; une erreur fatale de
 * hls.js rend la main aux sources progressives. `crossorigin="anonymous"` dès qu'il y a un streaming ou des
 * pistes (Chrome ne lit pas le HLS natif d'un autre domaine sans lui). Option `streaming` : `auto`, `native`,
 * `hlsjs` ou `off`.
 */
import {
  attachHlsStreaming,
  HLS_MIME_TYPE,
  heldVideoDelay,
  type Media,
  prefersReducedMotion,
  processingVisible,
  type StreamingHandle,
  type PlaceholderMode,
  placeholderStyle,
  resolvePlaceholderMode,
  type StreamingMode,
  type StreamingPlayback,
  streamingEnvironment,
  streamingPlayback,
  streamingUrl,
  VIDEO_EMPTY_POSTER_STYLE,
  VIDEO_FRAME_STYLE,
  VIDEO_LAYER_STYLE,
  VIDEO_PLAYER_STYLE,
  VIDEO_RETRY_LIMIT,
  videoEmptyStyle,
  videoLabel,
  videoMessageKey,
  videoPoster,
  videoSize,
  whenNearViewport,
} from '@surge-media/client'
import { computed, type CSSProperties, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch as watchSource } from 'vue'
import { useLiveMedia } from '../composables/media'
import { usePlaybackSignal, useViewSignal } from '../composables/analytics'
import { useDisplaySettings, useSurgeMedia } from '../context'
import { IconPause, IconPlay } from '../icons'
import SmProcessingStatus from './SmProcessingStatus.vue'

const props = withDefaults(defineProps<{
  media: Media
  /** Commandes du lecteur natif. */
  controls?: boolean
  /** Préchargement : `metadata` (défaut), `none`, `auto`. */
  preload?: 'none' | 'metadata' | 'auto'
  /** Rien n'est chargé avant que la vidéo approche de l'écran. */
  lazy?: boolean
  /** Image d'affiche : celle du média (vrai), une URL, ou aucune (faux). */
  poster?: boolean | string
  /** Largeur de l'affiche demandée au serveur (par défaut : celle de la vidéo, 1280 px au plus). */
  posterWidth?: number
  /** Pistes de texte du média (sous-titres, chapitres…). */
  tracks?: boolean
  /** Nom accessible du lecteur (sinon le titre du média). */
  label?: string
  /** Vidéo d'ambiance : muette, en boucle, lancée seule (jamais si l'utilisateur limite les animations), avec un bouton pause. */
  ambient?: boolean
  /** Suivre le traitement d'une vidéo en préparation (avec un client). */
  watch?: boolean
  /** Taille d'affichage (sinon celle de la vidéo, réduite à la largeur disponible). */
  width?: number
  height?: number
  /** Streaming adaptatif : `auto` (natif, sinon hls.js), `native` seulement, `hlsjs` d'abord, ou `off` (lecture progressive). */
  streaming?: StreamingMode
  /** Aperçu de l'affiche du média pendant son chargement : `color` (défaut), `thumbhash`, `none` ; sinon le réglage global. */
  placeholder?: PlaceholderMode
}>(), {
  controls: true,
  preload: 'metadata',
  poster: true,
  posterWidth: undefined,
  tracks: true,
  label: undefined,
  watch: true,
  width: undefined,
  height: undefined,
  streaming: 'auto',
  placeholder: undefined,
})

const emit = defineEmits<{
  /** Média relu pendant le suivi du traitement (version, sources, état). */
  update: [media: Media]
  /** Aucune source n'a pu être lue. */
  error: []
}>()

const { t } = useSurgeMedia()
const display = useDisplaySettings()
const live = useLiveMedia(() => props.media, () => props.watch, media => emit('update', media))
const video = ref<HTMLVideoElement | null>(null)
// Signal des composants : vue du lecteur ; lectures, sauf en mode ambiance (fond décoratif lu en boucle).
useViewSignal(() => props.media.id, video)
usePlaybackSignal(() => props.media.id, video, () => !props.ambient)

// ─── Sources (renouvelées seulement si leurs URL changent, jamais en pleine lecture) ───
const sourcesKey = computed(() => live.value.sources.map(source => source.url).join('|'))
const rendered = shallowRef(live.value.sources)
let swapPending = false

function applySources() {
  swapPending = false
  const element = video.value
  const time = element?.currentTime ?? 0
  rendered.value = live.value.sources
  void nextTick(() => {
    const next = video.value
    if (!next) return
    next.load()
    if (time > 0) next.addEventListener('loadedmetadata', () => { next.currentTime = time }, { once: true })
  })
}

watchSource(sourcesKey, () => {
  if (video.value && !video.value.paused) swapPending = true
  else applySources()
})

// ─── Streaming adaptatif ───
/** Lecture retenue au montage (le rendu serveur ne connaît pas le navigateur : progressive jusque-là). */
const playback = ref<StreamingPlayback>('progressive')
/** hls.js a échoué pour de bon : lecture progressive jusqu'à un autre streaming (nouvelle version, nouvelle URL). */
const streamFailed = ref(false)
const hlsUrl = computed(() => (props.streaming === 'off' || streamFailed.value ? null : streamingUrl(live.value)))
/**
 * Liste principale en premier `<source>` : dès le rendu serveur (le navigateur qui la lit nativement la choisit,
 * les autres passent aux sources suivantes), sauf quand hls.js tient le lecteur.
 */
const streamSource = computed(() => (hlsUrl.value && props.streaming !== 'hlsjs' && playback.value !== 'hlsjs' ? hlsUrl.value : null))
let hls: StreamingHandle | null = null
let streamSwapPending = false

function detachHls() {
  hls?.detach()
  hls = null
}

async function attachStreaming() {
  detachHls()
  const element = video.value
  const url = hlsUrl.value
  playback.value = element && url ? streamingPlayback(live.value, props.streaming, streamingEnvironment(element)) : 'progressive'
  if (playback.value !== 'hlsjs' || !element || !url) return
  const handle = await attachHlsStreaming(element, url, {
    onFatal: () => {
      hls = null
      streamFailed.value = true
      playback.value = 'progressive'
      void nextTick(() => video.value?.load())
    },
  })
  // Démonté ou autre streaming entre-temps : rien à garder.
  if (!handle || video.value !== element || hlsUrl.value !== url) {
    handle?.detach()
    if (!handle && playback.value === 'hlsjs') playback.value = 'progressive'
    return
  }
  hls = handle
}

// Nouvelle liste principale (version, lien renouvelé) : reprise, jamais en pleine lecture.
watchSource(() => streamingUrl(live.value), () => {
  streamFailed.value = false
  if (video.value && !video.value.paused) streamSwapPending = true
  else void nextTick(attachStreaming)
})

// ─── Affiche, dimensions, nom, pistes ───
const posterSrc = computed(() => videoPoster(live.value, props, display.value))
// Aperçu de l'affiche du média (pas d'une affiche fournie en URL) en fond du lecteur, retiré au lancement : l'affiche
// opaque le recouvre une fois chargée, et aucun fond ne reste autour de l'image en plein écran une fois la lecture lancée.
const started = ref(false)
watchSource(() => `${live.value.id}:${live.value.version}`, () => { started.value = false })
const posterPlaceholder = computed<CSSProperties>(() => (started.value || props.poster !== true || !posterSrc.value
  ? {}
  : placeholderStyle(live.value, resolvePlaceholderMode(props.placeholder, display.value.placeholder))))
const size = computed(() => videoSize(live.value, props))
const label = computed(() => videoLabel(live.value, props.label))
const textTracks = computed(() => props.tracks ? live.value.textTracks : [])
/** Lecteur en mode CORS : pistes ou streaming servis par un autre domaine que la page. */
const crossOrigin = computed(() => (textTracks.value.length > 0 || hlsUrl.value ? 'anonymous' : undefined))

const frame: CSSProperties = VIDEO_FRAME_STYLE
const playerStyle: CSSProperties = VIDEO_PLAYER_STYLE
const emptyStyle = computed<CSSProperties>(() => videoEmptyStyle(size.value.width, size.value.height))

// ─── Chargement différé ───
const preload = ref(props.lazy ? 'none' : props.preload)
let stopObserving: (() => void) | null = null

// ─── Mode ambiant ───
const paused = ref(true)
function toggle() {
  const element = video.value
  if (!element) return
  if (element.paused) void element.play().catch(() => {})
  else element.pause()
}

// ─── Erreurs : retenue par le serveur (503) ou source illisible ───
type State = 'ready' | 'held' | 'error'
const state = ref<State>('ready')
let retries = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null

/** Échec d'une source : seule la dernière compte (le navigateur essaie les suivantes) ; -1 = liste HLS sans source progressive. */
async function onSourceError(index: number) {
  if (index !== rendered.value.length - 1) return
  const delay = await heldVideoDelay(rendered.value[0]?.url ?? hlsUrl.value ?? live.value.url)
  if (delay !== null && retries < VIDEO_RETRY_LIMIT) {
    state.value = 'held'
    retries++
    retryTimer = setTimeout(() => {
      state.value = 'ready'
      void nextTick(() => video.value?.load())
    }, delay)
    return
  }
  state.value = 'error'
  emit('error')
}

watchSource(() => `${live.value.id}:${live.value.version}`, () => {
  retries = 0
  state.value = 'ready'
})

onMounted(() => {
  const element = video.value
  if (props.lazy && element) {
    stopObserving = whenNearViewport(element, () => {
      preload.value = props.preload
    })
  }
  if (props.ambient && element && !prefersReducedMotion()) {
    element.muted = true
    void element.play().catch(() => {})
  }
  void attachStreaming()
})

onBeforeUnmount(() => {
  stopObserving?.()
  if (retryTimer) clearTimeout(retryTimer)
  detachHls()
})

function onPause() {
  paused.value = true
  if (swapPending) applySources()
  if (streamSwapPending) {
    streamSwapPending = false
    void attachStreaming()
  }
}
</script>

<template>
  <div class="sm-video" :class="{ 'sm-video--ambient': props.ambient }" :style="frame">
    <template v-if="(rendered.length > 0 || hlsUrl) && state !== 'error'">
      <video
        ref="video"
        class="sm-video__player"
        :controls="props.controls && !props.ambient"
        :preload="preload"
        playsinline
        :muted="props.ambient"
        :loop="props.ambient"
        :poster="posterSrc"
        :width="size.width"
        :height="size.height"
        :aria-label="label || undefined"
        :crossorigin="crossOrigin"
        :style="[playerStyle, posterPlaceholder]"
        @play="paused = false; started = true"
        @pause="onPause"
        @ended="onPause"
      >
        <source
          v-if="streamSource"
          :key="streamSource"
          :src="streamSource"
          :type="HLS_MIME_TYPE"
          @error="rendered.length === 0 && onSourceError(-1)"
        >
        <source
          v-for="(source, index) in rendered"
          :key="source.url"
          :src="source.url"
          :type="source.type"
          @error="onSourceError(index)"
        >
        <track
          v-for="track in textTracks"
          :key="track.id"
          :kind="track.kind"
          :srclang="track.language"
          :label="track.label"
          :src="track.url"
          :default="track.default"
        >
        {{ t('video.unsupported') }}
      </video>
      <button
        v-if="props.ambient"
        type="button"
        class="sm-video__toggle"
        :aria-label="paused ? t('video.play') : t('video.pause')"
        @click="toggle"
      >
        <component :is="paused ? IconPlay : IconPause" :size="18" />
      </button>
      <p v-if="state === 'held'" class="sm-video__message" role="status">
        {{ t('video.held') }}
      </p>
    </template>
    <div v-else class="sm-video__empty" :style="emptyStyle">
      <img
        v-if="posterSrc"
        class="sm-video__poster"
        :src="posterSrc"
        alt=""
        :style="VIDEO_EMPTY_POSTER_STYLE"
      >
      <p class="sm-video__message" :style="VIDEO_LAYER_STYLE">
        {{ t(videoMessageKey(live, state === 'error')) }}
      </p>
      <SmProcessingStatus
        v-if="processingVisible(live.processing)"
        :processing="live.processing"
        :style="VIDEO_LAYER_STYLE"
      />
      <a class="sm-video__download" :href="live.url" download :style="VIDEO_LAYER_STYLE">{{ t('video.download') }}</a>
    </div>
  </div>
</template>
