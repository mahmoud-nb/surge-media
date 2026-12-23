<script setup lang="ts">
/**
 * Son d'un média SurgeMedia dans le lecteur natif du navigateur (commandes accessibles) : `<source>` dans l'ordre
 * du serveur (sinon l'original), pochette à côté du lecteur, jamais de lecture automatique ni de boucle (WCAG 1.4.2).
 * Transcription synchronisée (WCAG 1.2.1) : les navigateurs n'affichent pas les répliques d'un `<audio>`, alors la
 * piste choisie est chargée en mode `hidden` et ses répliques sont listées sous le lecteur, chacune comme un bouton
 * qui place la lecture à son début (sans la lancer) ; la réplique en cours est mise en évidence (`aria-current`) et
 * la liste défile jusqu'à elle, sauf quand le focus y est. Choix de la piste s'il y en a plusieurs (transcriptions
 * et traductions), téléchargement du fichier `.vtt`, repliable (`<details>`). Langue de la piste (`lang`) sur le texte
 * des répliques seulement : les textes de l'interface (« Écouter à partir de… ») gardent la langue de la page. Sans
 * source lisible : message, état du traitement et lien vers l'original ; un son que le serveur convertit (AIFF, WMA…)
 * est suivi avec un client, et le lecteur apparaît dès que sa version est prête. La logique sans framework est dans le client (`bindTranscript`, `audioSources`, styles en ligne).
 *
 *   <SmAudio :media="media" />
 *   <SmAudio :media="media" :transcript="false" :cover="false" />
 */
import {
  AUDIO_FRAME_STYLE,
  AUDIO_MAIN_STYLE,
  AUDIO_PLAYER_STYLE,
  audioCoverSource,
  audioCoverStyle,
  audioMessageKey,
  audioPlayable,
  audioSources,
  bindTranscript,
  formatClock,
  formatDuration,
  initialTranscriptTrack,
  type Media,
  type PlaceholderMode,
  placeholderStyle,
  processingVisible,
  resolvePlaceholderMode,
  revealActiveCue,
  TRANSCRIPT_LIST_STYLE,
  TRANSCRIPT_TIME_STYLE,
  type TranscriptBinding,
  type TranscriptCue,
  transcriptCueStyle,
  transcriptTracks,
  videoLabel,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, type CSSProperties, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch as watchSource } from 'vue'
import { usePlaceholder } from '../composables/image'
import { usePlaybackSignal, useViewSignal } from '../composables/analytics'
import { useLiveMedia } from '../composables/media'
import { useDisplaySettings, useSurgeMedia } from '../context'
import SmProcessingStatus from './SmProcessingStatus.vue'

const props = withDefaults(defineProps<{
  media: Media
  /** Commandes du lecteur natif. */
  controls?: boolean
  /** Préchargement : `metadata` (défaut), `none`, `auto`. */
  preload?: 'none' | 'metadata' | 'auto'
  /** Pochette à côté du lecteur, quand le son en a une. */
  cover?: boolean
  /** Côté de la pochette, en pixels CSS. */
  coverSize?: number
  /** Transcription synchronisée sous le lecteur (pistes `captions` et `subtitles` du média). */
  transcript?: boolean
  /** Transcription dépliée au départ. */
  transcriptOpen?: boolean
  /** Pistes de texte du média dans le lecteur (sans elles, pas de transcription). */
  tracks?: boolean
  /** Nom accessible du lecteur (sinon le titre du média, puis sa description courte). */
  label?: string
  /** Suivre le traitement d'un son en préparation (avec un client). */
  watch?: boolean
  /** Aperçu de la pochette pendant son chargement : `color` (défaut), `thumbhash`, `none` ; sinon le réglage global. */
  placeholder?: PlaceholderMode
}>(), {
  controls: true,
  preload: 'metadata',
  cover: true,
  coverSize: 96,
  transcript: true,
  transcriptOpen: true,
  tracks: true,
  label: undefined,
  watch: true,
  placeholder: undefined,
})

const emit = defineEmits<{
  /** Média relu pendant le suivi du traitement (sources, pochette, état). */
  update: [media: Media]
  /** Aucune source n'a pu être lue. */
  error: []
}>()

const { locale, t } = useSurgeMedia()
const display = useDisplaySettings()
const live = useLiveMedia(() => props.media, () => props.watch, media => emit('update', media))
const audio = ref<HTMLAudioElement | null>(null)
// Signal des composants : vue et lectures du lecteur.
useViewSignal(() => props.media.id, audio)
usePlaybackSignal(() => props.media.id, audio)
const listEl = ref<HTMLOListElement | null>(null)
const selectId = useId()

// ─── Lecteur ───
/** Rien à lire tant qu'un format converti n'a pas sa version (conversion en attente, en cours ou en échec). */
const playable = computed(() => audioPlayable(live.value))
const sources = computed(() => audioSources(live.value))
const sourcesKey = computed(() => sources.value.map(source => source.url).join('|'))
const label = computed(() => videoLabel(live.value, props.label))
const textTracks = computed(() => (props.tracks ? live.value.textTracks : []))
/** Lecteur en mode CORS dès qu'il y a des pistes : lire leurs répliques exige des fichiers servis en CORS. */
const crossOrigin = computed(() => (textTracks.value.length > 0 ? 'anonymous' : undefined))
const cover = computed(() => (props.cover ? audioCoverSource(live.value, props.coverSize, display.value) : null))
const coverFailed = ref(false)
const coverStyle = computed<CSSProperties>(() => audioCoverStyle(live.value, props.coverSize))
const coverElement = ref<HTMLImageElement | null>(null)
// Pochette carrée recadrée sur le point d'intérêt (rapport 1), comme une vignette.
const coverPlaceholder = usePlaceholder(
  () => placeholderStyle(live.value, resolvePlaceholderMode(props.placeholder, display.value.placeholder), { aspect: 1 }),
  coverElement,
  () => `${live.value.id}:${live.value.version}`,
)
const frame: CSSProperties = AUDIO_FRAME_STYLE
const main: CSSProperties = AUDIO_MAIN_STYLE
const playerStyle: CSSProperties = AUDIO_PLAYER_STYLE

// Nouvelles sources (version, liens renouvelés) : rechargées seulement à l'arrêt, position gardée.
watchSource(sourcesKey, () => {
  const element = audio.value
  if (!element || !element.paused) return
  const time = element.currentTime
  void nextTick(() => {
    element.load()
    if (time > 0) element.addEventListener('loadedmetadata', () => { element.currentTime = time }, { once: true })
  })
})

// ─── Erreur : aucune source lisible ───
const failed = ref(false)
function onSourceError(index: number) {
  if (index !== sources.value.length - 1) return
  failed.value = true
  emit('error')
}
// Autre média, autre version, ou nouveau rendu (version AAC prête après un original illisible ici) : nouvel essai. Les
// rendus et non leurs URL : un lien signé renouvelé ne relance pas une lecture qui a échoué.
watchSource(() => [live.value.id, live.value.version, ...sources.value.map(source => source.rendition ?? 'original')].join(':'), () => {
  failed.value = false
})
watchSource(() => [live.value.id, live.value.version, live.value.poster ? 'cover' : ''].join(':'), () => {
  coverFailed.value = false
})

// ─── Transcription ───
const tracksForTranscript = computed(() => (props.transcript ? transcriptTracks(textTracks.value) : []))
const selectedId = ref(initialTranscriptTrack(tracksForTranscript.value)?.id ?? '')
watchSource(tracksForTranscript, (list) => {
  if (!list.some(track => track.id === selectedId.value)) selectedId.value = initialTranscriptTrack(list)?.id ?? ''
})
const selected = computed(() => tracksForTranscript.value.find(track => track.id === selectedId.value) ?? null)
const cues = shallowRef<TranscriptCue[]>([])
const activeIndex = ref(-1)
const state = ref<'loading' | 'ready' | 'error'>('loading')
let binding: TranscriptBinding | null = null

function bind() {
  binding?.()
  binding = null
  cues.value = []
  activeIndex.value = -1
  state.value = 'loading'
  const element = audio.value
  const track = selected.value
  if (!element || !track) return
  binding = bindTranscript(element, track.id, {
    onCues(list) {
      cues.value = list
      state.value = 'ready'
    },
    onActive(index) {
      activeIndex.value = index
    },
    onError() {
      state.value = 'error'
    },
  })
}

// Lecteur recréé, pistes modifiées ou autre piste choisie : après la mise à jour du DOM.
watchSource(() => [audio.value, selectedId.value, textTracks.value.map(track => `${track.id}:${track.url}`).join(' ')], bind, { flush: 'post' })
onMounted(bind)
onBeforeUnmount(() => binding?.())

watchSource(activeIndex, async (index) => {
  await nextTick()
  if (listEl.value) revealActiveCue(listEl.value, index)
})

/** Place la lecture au début de la réplique, sans la lancer : la personne garde la main sur le lecteur. */
function seek(cue: TranscriptCue) {
  const element = audio.value
  if (element) element.currentTime = cue.start
}

function optionLabel(track: { label: string, kind: string }) {
  return t('audio.transcript.option', { label: track.label, kind: t(`audio.transcript.kinds.${track.kind}`) })
}
</script>

<template>
  <div class="sm-audio" :style="frame">
    <template v-if="playable && !failed">
      <div class="sm-audio__main" :style="main">
        <img
          v-if="cover && !coverFailed"
          ref="coverElement"
          class="sm-audio__cover"
          :src="cover.src"
          :srcset="cover.srcset"
          :width="props.coverSize"
          :height="props.coverSize"
          alt=""
          decoding="async"
          :style="[coverStyle, coverPlaceholder.style.value]"
          @load="coverPlaceholder.markLoaded()"
          @error="coverFailed = true"
        >
        <audio
          ref="audio"
          :key="live.id"
          class="sm-audio__player"
          :controls="props.controls"
          :preload="props.preload"
          :aria-label="label || undefined"
          :crossorigin="crossOrigin"
          :style="playerStyle"
        >
          <source
            v-for="(source, index) in sources"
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
            :data-track-id="track.id"
          >
          <slot name="fallback" :media="live">
            {{ t('audio.unsupported') }}
          </slot>
        </audio>
      </div>
      <details v-if="selected" class="sm-audio__transcript" :open="props.transcriptOpen">
        <summary class="sm-audio__summary">
          {{ t('audio.transcript.title') }}
        </summary>
        <div class="sm-audio__body">
          <div class="sm-audio__tools">
            <span v-if="tracksForTranscript.length > 1" class="sm-audio__choice">
              <label :for="selectId">{{ t('audio.transcript.choose') }}</label>
              <select :id="selectId" v-model="selectedId" class="sm-audio__select">
                <option v-for="track in tracksForTranscript" :key="track.id" :value="track.id">
                  {{ optionLabel(track) }}
                </option>
              </select>
            </span>
            <a class="sm-audio__download" :href="selected.url" :download="`${selected.label}.vtt`">
              {{ t('audio.transcript.download') }}<span :style="VISUALLY_HIDDEN">{{ t('audio.transcript.downloadOf', { label: selected.label }) }}</span>
            </a>
          </div>
          <p v-if="state === 'loading'" class="sm-audio__state">
            {{ t('audio.transcript.loading') }}
          </p>
          <p v-else-if="state === 'error'" class="sm-audio__state">
            {{ t('audio.transcript.error') }}
          </p>
          <p v-else-if="cues.length === 0" class="sm-audio__state">
            {{ t('audio.transcript.empty') }}
          </p>
          <ol v-else ref="listEl" class="sm-audio__cues" :style="TRANSCRIPT_LIST_STYLE">
            <li v-for="(cue, index) in cues" :key="index">
              <button
                type="button"
                class="sm-audio__cue"
                :class="{ 'sm-audio__cue--active': index === activeIndex }"
                :aria-current="index === activeIndex ? 'true' : undefined"
                :style="transcriptCueStyle(index === activeIndex)"
                @click="seek(cue)"
              >
                <span class="sm-audio__time" aria-hidden="true" :style="TRANSCRIPT_TIME_STYLE">{{ formatClock(Math.floor(cue.start)) }}</span>
                <span class="sm-audio__text">
                  <span :style="VISUALLY_HIDDEN">{{ t('audio.transcript.seek', { time: formatDuration(Math.floor(cue.start), locale) }) }}</span>{{ ' ' }}
                  <template v-if="cue.speaker">
                    <strong class="sm-audio__speaker">{{ t('audio.transcript.speaker', { name: cue.speaker }) }}</strong>{{ ' ' }}
                  </template>
                  <span :lang="selected.language">{{ cue.text }}</span>
                </span>
              </button>
            </li>
          </ol>
        </div>
      </details>
    </template>
    <div v-else class="sm-audio__empty">
      <p class="sm-audio__message">
        {{ t(audioMessageKey(live)) }}
      </p>
      <SmProcessingStatus v-if="processingVisible(live.processing)" :processing="live.processing" />
      <a class="sm-audio__original" :href="live.url" download>{{ t('audio.download') }}</a>
    </div>
  </div>
</template>
