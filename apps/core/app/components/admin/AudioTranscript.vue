<script setup lang="ts">
/**
 * Aperçu de la transcription d'un son (A1-3, .claude/architecture-audio.md § 9), comme le fera `SmAudio` : les
 * navigateurs n'affichent pas les répliques d'un `<audio>`, alors la piste choisie est chargée en mode `hidden`
 * et ses répliques (`track.cues`) sont listées sous le lecteur, chacune comme un bouton qui place la lecture à son
 * début. La réplique en cours (`cuechange`) est mise en évidence (fond, filet et `aria-current`) ; la liste défile
 * jusqu'à elle, sauf quand le focus est dans la liste (lecture au clavier pas dérangée). Choix de la piste s'il y
 * en a plusieurs (transcriptions et traductions), téléchargement du fichier `.vtt`. Repliable (`<details>`). Langue de
 * la piste (`lang`) sur le texte des répliques seulement : les textes de l'interface gardent la langue de la page.
 *
 *   <AdminAudioTranscript :player="player" :tracks="media.textTracks" />
 *
 * Les `<track>` du lecteur portent `data-track-id` (identifiant de la piste) : c'est ainsi que la piste est
 * retrouvée dans l'élément `<audio>`.
 */
import { Download } from '@lucide/vue'
import type { TextTrackKind } from '#shared/utils/text-tracks'

interface TranscriptTrack {
  id: string
  kind: TextTrackKind
  language: string
  label: string
  isDefault: boolean
  url: string
}

interface Cue {
  start: number
  /** Intervenant de la réplique (balise `<v Nom>` du WebVTT), sinon null. */
  speaker: string | null
  text: string
}

const props = defineProps<{
  /** Élément `<audio>` du lecteur (null tant qu'il n'est pas monté, ou sans source lisible). */
  player: HTMLMediaElement | null
  /** Pistes du média : seules les transcriptions (`CAPTIONS`) et traductions (`SUBTITLES`) sont proposées. */
  tracks: readonly TranscriptTrack[]
}>()

const { t, locale } = useI18n()
const selectId = useId()
const listEl = useTemplateRef<HTMLOListElement>('listEl')

const transcriptTracks = computed(() => props.tracks.filter(track => track.kind === 'CAPTIONS' || track.kind === 'SUBTITLES'))
const selectedId = ref('')
// Piste montrée d'abord : la transcription par défaut, sinon une piste par défaut, sinon une transcription.
watch(transcriptTracks, (list) => {
  if (list.some(track => track.id === selectedId.value)) return
  const first = list.find(track => track.isDefault && track.kind === 'CAPTIONS')
    ?? list.find(track => track.isDefault)
    ?? list.find(track => track.kind === 'CAPTIONS')
    ?? list[0]
  selectedId.value = first?.id ?? ''
}, { immediate: true })
const selected = computed(() => transcriptTracks.value.find(track => track.id === selectedId.value) ?? null)

const options = computed(() => transcriptTracks.value.map(track => ({
  value: track.id,
  label: t('media.audio.transcript.option', { label: track.label, kind: t(`media.tracks.audioKinds.${track.kind}`) }),
})))

const cues = shallowRef<Cue[]>([])
const activeIndex = ref(-1)
const state = ref<'loading' | 'ready' | 'error'>('loading')

/** Texte d'une réplique sans balises (entités décodées par le navigateur), espaces et retours à la ligne réduits. */
function cueText(cue: TextTrackCue): string {
  const vtt = cue as VTTCue
  const text = typeof vtt.getCueAsHTML === 'function' ? vtt.getCueAsHTML().textContent ?? '' : ''
  return text.replace(/\s+/g, ' ').trim()
}

/** Intervenant de la réplique : nom de sa première balise de voix (`<v Nom>` ou `<v.classe Nom>`). */
function cueSpeaker(cue: TextTrackCue): string | null {
  const match = /<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec((cue as VTTCue).text ?? '')
  return match?.[1]?.trim() || null
}

let unbind: (() => void) | null = null

/**
 * Lie l'aperçu à la piste choisie : elle seule passe en mode `hidden` (les autres transcriptions sont
 * désactivées, les chapitres restent tels quels), ses répliques sont lues une fois chargées, et `cuechange`
 * suit la réplique en cours.
 */
function bind() {
  unbind?.()
  unbind = null
  cues.value = []
  activeIndex.value = -1
  const player = props.player
  const track = selected.value
  if (!player || !track) {
    state.value = 'loading'
    return
  }
  const elements = [...player.querySelectorAll<HTMLTrackElement>('track[data-track-id]')]
  const element = elements.find(candidate => candidate.dataset.trackId === track.id)
  if (!element) {
    state.value = 'error'
    return
  }
  const transcriptIds = new Set(transcriptTracks.value.map(item => item.id))
  for (const other of elements) {
    if (other !== element && transcriptIds.has(other.dataset.trackId ?? '')) other.track.mode = 'disabled'
  }
  const textTrack = element.track
  textTrack.mode = 'hidden'

  // Plusieurs répliques actives (chevauchement, ou limite exacte : la précédente finit où la suivante commence) :
  // la dernière commencée.
  const updateActive = () => {
    const active = [...(textTrack.activeCues ?? [])].reduce<TextTrackCue | null>((latest, cue) => (!latest || cue.startTime >= latest.startTime ? cue : latest), null)
    activeIndex.value = active ? [...(textTrack.cues ?? [])].indexOf(active) : -1
  }
  const read = () => {
    cues.value = [...(textTrack.cues ?? [])].map(cue => ({ start: cue.startTime, speaker: cueSpeaker(cue), text: cueText(cue) }))
    state.value = 'ready'
    updateActive()
  }
  const failed = () => {
    state.value = 'error'
  }
  textTrack.addEventListener('cuechange', updateActive)
  if (element.readyState === HTMLTrackElement.LOADED) {
    read()
  }
  else if (element.readyState === HTMLTrackElement.ERROR) {
    failed()
  }
  else {
    state.value = 'loading'
    element.addEventListener('load', read)
    element.addEventListener('error', failed)
  }
  unbind = () => {
    textTrack.removeEventListener('cuechange', updateActive)
    element.removeEventListener('load', read)
    element.removeEventListener('error', failed)
  }
}

// Lecteur recréé (nouvelle version), pistes modifiées ou autre piste choisie : après la mise à jour du DOM.
watch(
  () => [props.player, selectedId.value, props.tracks.map(track => `${track.id}:${track.url}`).join(' ')],
  bind,
  { flush: 'post' },
)
onMounted(bind)
onBeforeUnmount(() => unbind?.())

/** Place la lecture au début de la réplique (sans la lancer : la personne garde la main sur le lecteur). */
function seek(cue: Cue) {
  // Élément du DOM transmis par le parent (pas un état Vue) : sa position de lecture est la seule chose changée.
  const element = props.player
  if (element) element.currentTime = cue.start
}

// Réplique en cours hors de la zone visible : la liste défile jusqu'à elle (instantanément, sans animation),
// sauf quand le focus est dans la liste.
watch(activeIndex, async (index) => {
  await nextTick()
  const list = listEl.value
  if (!list || index < 0 || list.contains(document.activeElement)) return
  const item = list.children[index] as HTMLElement | undefined
  if (!item) return
  const itemBox = item.getBoundingClientRect()
  const listBox = list.getBoundingClientRect()
  if (itemBox.top < listBox.top || itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.top - listBox.top - 8
})
</script>

<template>
  <details v-if="selected" open class="rounded-xl border border-border bg-surface shadow-xs">
    <summary class="cursor-pointer rounded-xl px-5 py-3 text-base font-semibold text-foreground hover:bg-muted">
      {{ t('media.audio.transcript.title') }}
    </summary>
    <div class="grid gap-3 border-t border-border p-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div v-if="transcriptTracks.length > 1" class="grid min-w-56 flex-1 gap-1.5">
          <label :for="selectId" class="text-sm font-medium text-foreground">{{ t('media.audio.transcript.choose') }}</label>
          <UiSelect :id="selectId" v-model="selectedId" :options="options" />
        </div>
        <UiButton :to="selected.url" variant="ghost" size="sm" :download="`${selected.label}.vtt`" external>
          <Download aria-hidden="true" />
          {{ t('media.audio.transcript.download') }}<span class="sr-only"> : {{ selected.label }}</span>
        </UiButton>
      </div>
      <p v-if="state === 'loading'" class="text-sm text-muted-foreground">
        {{ t('media.audio.transcript.loading') }}
      </p>
      <p v-else-if="state === 'error'" class="text-sm text-foreground">
        {{ t('media.audio.transcript.error') }}
      </p>
      <p v-else-if="cues.length === 0" class="text-sm text-muted-foreground">
        {{ t('media.audio.transcript.empty') }}
      </p>
      <ol v-else ref="listEl" class="grid max-h-80 gap-0.5 overflow-y-auto">
        <li v-for="(cue, index) in cues" :key="index">
          <button
            type="button"
            :aria-current="index === activeIndex ? 'true' : undefined"
            :class="cn(
              'flex w-full gap-3 rounded-md border-l-2 px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted',
              index === activeIndex ? 'border-primary bg-primary-soft font-medium' : 'border-transparent',
            )"
            @click="seek(cue)"
          >
            <span class="shrink-0 pt-px font-mono text-xs text-muted-foreground tabular-nums" aria-hidden="true">{{ formatClock(Math.floor(cue.start)) }}</span>
            <span class="min-w-0 break-words">
              <span class="sr-only">{{ t('media.audio.transcript.seek', { time: formatDuration(Math.floor(cue.start), locale) }) }}</span>{{ ' ' }}
              <template v-if="cue.speaker">
                <strong class="font-semibold">{{ t('media.audio.transcript.speaker', { name: cue.speaker }) }}</strong>{{ ' ' }}
              </template>
              <span :lang="selected.language">{{ cue.text }}</span>
            </span>
          </button>
        </li>
      </ol>
    </div>
  </details>
</template>
