<script setup lang="ts">
/**
 * Aperçu (PG7) : barre (largeur, thème, langue, fond, statistiques), iframe de même origine et poignée de largeur (motif ARIA
 * « séparateur » : flèches, Maj + flèches, Début, Fin). La largeur de l'iframe est la vraie largeur de fenêtre du
 * composant : `sizes` et les media queries d'un `<picture>` y sont calculés comme dans une application.
 */
import { Moon, Sun } from '@lucide/vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { LOCALES, useI18n } from '../i18n'
import { accept, type ParentMessage, type PreviewMessage, type PreviewResource, type RenderRequest, send, type SignalBatch, type SignalStatus } from '../preview/bridge'
import UiSegmented, { type SegmentOption } from '../ui/UiSegmented.vue'
import type { PreviewSettings } from './state'

const props = defineProps<{
  request: RenderRequest
  title: string
  /** Le composant mesure des vues ou des lectures : interrupteur « Statistiques » (option `analytics`). */
  measures?: boolean
}>()
const settings = defineModel<PreviewSettings>('settings', { required: true })
const emit = defineEmits<{
  event: [name: string, payload: unknown, at: number]
  set: [name: string, value: unknown]
  rendered: [html: string]
  resources: [items: PreviewResource[]]
  signal: [batch: SignalBatch, at: number]
  signalStatus: [status: SignalStatus]
}>()

const analyticsId = useId()
const analyticsHintId = useId()

const { t } = useI18n()
const MIN_WIDTH = 200
const PRESETS = [360, 768, 1024] as const
/** Bordures de l'iframe (2 px) + poignée (12 px) et sa marge (4 px), autour de la largeur de l'aperçu. */
const CHROME = 18

const frame = ref<HTMLIFrameElement | null>(null)
const area = ref<HTMLElement | null>(null)
const ready = ref(false)
const height = ref(0)
/** Une fenêtre du composant remplit le cadre (visionneuse). */
let overlay = false
const available = ref(1024)
const dragging = ref(false)

const widthOptions = computed<SegmentOption<string>[]>(() => [
  ...PRESETS.map(value => ({ value: String(value), label: t('workbench.widthValue', { width: value }) })),
  { value: 'full', label: t('workbench.widthFull') },
])
const widthChoice = computed<string | null>({
  get: () => {
    const { width } = settings.value
    return width === 'full' || (PRESETS as readonly number[]).includes(width) ? String(width) : null
  },
  set: (value) => {
    if (value !== null) update({ width: value === 'full' ? 'full' : Number(value) })
  },
})
const themeOptions = computed<SegmentOption<'light' | 'dark'>[]>(() => [
  { value: 'light', label: t('theme.light'), icon: Sun },
  { value: 'dark', label: t('theme.dark'), icon: Moon },
])
const localeOptions = computed(() => LOCALES.map(code => ({ value: code, label: code.toUpperCase() })))
const backgroundOptions = computed(() => (['plain', 'checker'] as const).map(value => ({ value, label: t(`workbench.backgrounds.${value}`) })))

function update(patch: Partial<PreviewSettings>) {
  settings.value = { ...settings.value, ...patch }
}

/** Largeur affichée, en pixels (bornée par la place disponible). */
const pixels = computed(() => {
  const { width } = settings.value
  return width === 'full' ? available.value : Math.max(MIN_WIDTH, Math.min(width, available.value))
})

function setWidth(value: number) {
  const width = Math.round(Math.max(MIN_WIDTH, Math.min(value, available.value)))
  update({ width: width >= available.value ? 'full' : width })
}

function onKeydown(event: KeyboardEvent) {
  const step = event.shiftKey ? 50 : 10
  const actions: Record<string, () => void> = {
    ArrowLeft: () => setWidth(pixels.value - step),
    ArrowRight: () => setWidth(pixels.value + step),
    Home: () => setWidth(MIN_WIDTH),
    End: () => update({ width: 'full' }),
  }
  const action = actions[event.key]
  if (!action) return
  event.preventDefault()
  action()
}

function onPointerDown(event: PointerEvent) {
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  dragging.value = true
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value || !area.value) return
  setWidth(event.clientX - area.value.getBoundingClientRect().left)
}

function onPointerUp() {
  dragging.value = false
}

/** « Envoyer maintenant » de l'inspecteur. */
function flush() {
  const target = frame.value?.contentWindow
  if (ready.value && target) send<ParentMessage>(target, { type: 'flush' })
}

defineExpose({ flush })

// Requête copiée en objets simples : un proxy réactif ne passe pas `postMessage`.
function post() {
  const target = frame.value?.contentWindow
  if (ready.value && target) {
    send<ParentMessage>(target, { type: 'render', request: JSON.parse(JSON.stringify(props.request)) as RenderRequest })
  }
}

watch(() => props.request, post, { deep: true })

function onMessage(event: MessageEvent) {
  const message = accept<PreviewMessage>(event, frame.value?.contentWindow)
  if (!message) return
  switch (message.type) {
    case 'ready':
      ready.value = true
      post()
      break
    case 'size':
      height.value = message.height
      if (message.overlay && !overlay) void nextTick(() => frame.value?.scrollIntoView({ block: 'nearest' }))
      overlay = message.overlay
      break
    case 'set':
      emit('set', message.name, message.value)
      break
    case 'rendered':
      emit('rendered', message.html)
      break
    case 'resources':
      emit('resources', message.items)
      break
    case 'event':
      emit('event', message.name, message.payload, message.at)
      break
    case 'signal':
      emit('signal', message.batch, message.at)
      break
    case 'signal-status':
      emit('signalStatus', message.status)
      break
  }
}

let observer: ResizeObserver | undefined
onMounted(() => {
  window.addEventListener('message', onMessage)
  observer = new ResizeObserver(([entry]) => {
    if (entry) available.value = Math.max(MIN_WIDTH, Math.floor(entry.contentRect.width) - CHROME)
  })
  if (area.value) observer.observe(area.value)
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  observer?.disconnect()
})
</script>

<template>
  <div class="space-y-3">
    <div role="group" :aria-label="t('workbench.previewSettings')" class="flex flex-wrap items-center gap-2">
      <UiSegmented v-model="widthChoice" :options="widthOptions" :legend="t('workbench.width')" />
      <UiSegmented :model-value="settings.theme" :options="themeOptions" :legend="t('workbench.previewTheme')" icon-only @update:model-value="value => value && update({ theme: value })" />
      <UiSegmented :model-value="settings.locale" :options="localeOptions" :legend="t('workbench.previewLocale')" @update:model-value="value => value && update({ locale: value })" />
      <UiSegmented :model-value="settings.background" :options="backgroundOptions" :legend="t('workbench.background')" @update:model-value="value => value && update({ background: value })" />
      <div v-if="props.measures" class="flex items-center gap-2">
        <SwitchRoot
          :id="analyticsId"
          :model-value="settings.analytics"
          :aria-describedby="analyticsHintId"
          class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-input bg-muted transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary"
          @update:model-value="value => update({ analytics: value })"
        >
          <SwitchThumb class="block size-4 translate-x-1 rounded-full bg-foreground transition-transform data-[state=checked]:translate-x-6 data-[state=checked]:bg-primary-foreground" />
        </SwitchRoot>
        <label :for="analyticsId" class="text-sm font-medium">{{ t('workbench.analytics') }}</label>
        <span :id="analyticsHintId" class="sr-only">{{ t('workbench.analyticsHint') }}</span>
      </div>
    </div>

    <div ref="area" class="bg-checker overflow-hidden rounded-xl border border-border p-2">
      <div class="relative flex" :style="{ width: `${pixels + CHROME}px`, maxWidth: '100%' }">
        <iframe
          ref="frame"
          src="/preview.html"
          :title="props.title"
          class="box-content block shrink-0 rounded-lg border border-border bg-surface"
          :class="{ 'pointer-events-none': dragging }"
          :style="{ height: `${Math.max(height, 128)}px`, width: `${pixels}px` }"
        />
        <div
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="t('workbench.resize')"
          :aria-valuenow="pixels"
          :aria-valuemin="MIN_WIDTH"
          :aria-valuemax="available"
          :aria-valuetext="t('workbench.widthValue', { width: pixels })"
          class="group ml-1 flex w-3 shrink-0 cursor-ew-resize touch-none items-center justify-center rounded-md hover:bg-muted"
          @keydown="onKeydown"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <span class="h-10 w-1 rounded-full bg-border-strong group-hover:bg-primary group-focus-visible:bg-primary" aria-hidden="true" />
        </div>
      </div>
    </div>
    <p class="text-xs text-muted-foreground" aria-hidden="true">
      {{ t('workbench.widthValue', { width: pixels }) }}
    </p>
  </div>
</template>
