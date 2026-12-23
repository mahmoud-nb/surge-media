<script setup lang="ts">
/**
 * Atelier d'un composant (§ 3.2) : aperçu en iframe, panneau des props, inspecteur, code ; puis exemples et
 * référence. Bureau : props à droite, collantes ; plus étroit : props sous l'aperçu (ordre du DOM = ordre de lecture).
 * Les composants d'une même page partagent l'atelier (la page le recrée : clé `page`).
 */
import { computed, ref, toRef } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { type CatalogEntry, useMediaCatalog } from '../data/catalog'
import { usePresetNames } from '../data/presets'
import { type ComponentDoc, findScenario, REAL_SCENARIO, triggerOf } from '../docs/schema'
import { useI18n } from '../i18n'
import type { RenderRequest } from '../preview/bridge'
import CodePanel from './CodePanel.vue'
import ExamplesList from './ExamplesList.vue'
import InspectorPanel from './InspectorPanel.vue'
import PreviewPane from './PreviewPane.vue'
import PropsPanel from './props/PropsPanel.vue'
import ReferenceTables from './ReferenceTables.vue'
import { useWorkbench } from './state'

const props = defineProps<{ doc: ComponentDoc }>()

/** Composants qui mesurent des vues ou des lectures (signal des composants, option `analytics`, AN-3). */
const MEASURING = new Set(['SmAudio', 'SmGallery', 'SmImage', 'SmLightbox', 'SmMedia', 'SmPicture', 'SmThumbnail', 'SmVideo'])

const { t } = useI18n()
const doc = toRef(props, 'doc')
// PG3 : clé publique (médias publics) pour l'affichage public, jetons délégués sinon (médias privés, envoi).
const publishable = props.doc.credential === 'publishable'
const credential = publishable ? 'auto' : 'delegated'
const hasMedia = props.doc.media !== null
const READY: CatalogEntry = { status: 'ready', items: [], error: null, unreachable: false, retryIn: null }
const catalog = hasMedia
  ? useMediaCatalog(() => (props.doc.media && props.doc.media.kind !== 'any' ? props.doc.media.kind : null), {
      visibility: props.doc.media?.visibility ?? (publishable ? 'public' : undefined),
      credential,
    })
  : { state: computed(() => READY), message: computed(() => null), reload: async () => {} }
const presets = hasMedia ? usePresetNames(credential) : computed<string[]>(() => [])
const workbench = useWorkbench(doc)
const { values, props: changed, mediaId, scenario, preview, html, resources, events, signals, signalStatus } = workbench
const measures = MEASURING.has(props.doc.name)
const analytics = computed(() => measures && preview.value.analytics)
const pane = ref<{ flush: () => void } | null>(null)

/** Média réel : celui de l'adresse s'il existe encore, sinon le premier du catalogue ; aucun si le composant les reçoit tous. */
const selected = computed(() => {
  if (props.doc.media?.prop === 'list') return null
  const items = catalog.state.value.items
  return items.find(item => item.id === mediaId.value) ?? items[0] ?? null
})
const selectedId = computed<string | null>({
  get: () => selected.value?.id ?? null,
  set: value => (mediaId.value = value),
})
const activeScenario = computed(() => findScenario(props.doc, scenario.value))
/** Média de l'aperçu : le scénario simulé appliqué au média réel (rien n'est envoyé au serveur). */
const media = computed(() => (selected.value && activeScenario.value ? activeScenario.value.apply(selected.value) : selected.value))
const scenarioId = computed({
  get: () => activeScenario.value?.id ?? REAL_SCENARIO,
  set: (value: string) => (scenario.value = value),
})

const request = computed<RenderRequest>(() => ({
  component: props.doc.name,
  props: { ...changed.value, ...activeScenario.value?.props },
  media: media.value,
  items: props.doc.media?.prop === 'list' ? catalog.state.value.items : [],
  trigger: triggerOf(props.doc, changed.value)?.[preview.value.locale] ?? null,
  mediaProp: props.doc.media?.prop ?? null,
  scenario: scenarioId.value,
  events: Object.keys(props.doc.events),
  locale: preview.value.locale,
  theme: preview.value.theme,
  background: preview.value.background,
  credential: props.doc.credential,
  analytics: analytics.value,
}))

/** Événement du composant ; `update:…` (v-model) change aussi la valeur dans le panneau, comme dans une application. */
function onEvent(name: string, payload: unknown, at: number) {
  workbench.logEvent(name, payload, at)
  const model = name.startsWith('update:') ? name.slice('update:'.length) : ''
  if (props.doc.props[model]?.control) workbench.set(model, payload)
}
</script>

<template>
  <div class="space-y-12">
    <CatalogStatus :state="catalog.state.value" :message="catalog.message.value" :allow-empty="!hasMedia" @retry="catalog.reload">
      <div class="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <section :aria-label="t('workbench.preview')" class="min-w-0 xl:col-start-1">
          <PreviewPane
            ref="pane"
            v-model:settings="preview"
            :measures="measures"
            :request="request"
            :title="t('workbench.previewTitle', { name: props.doc.name })"
            @event="onEvent"
            @set="workbench.set"
            @rendered="value => (html = value)"
            @resources="value => (resources = value)"
            @signal="workbench.logSignal"
            @signal-status="value => (signalStatus = value)"
          />
        </section>
        <PropsPanel
          v-model:media-id="selectedId"
          v-model:scenario="scenarioId"
          class="xl:sticky xl:top-20 xl:col-start-2 xl:row-span-3 xl:row-start-1 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto"
          :doc="props.doc"
          :values="values"
          :items="catalog.state.value.items"
          :presets="presets"
          @set="workbench.set"
          @reset="workbench.reset"
        />
        <InspectorPanel
          class="xl:col-start-1"
          :html="html"
          :resources="resources"
          :events="events"
          :media="selected"
          :measures="measures"
          :analytics="analytics"
          :signals="signals"
          :signal-status="signalStatus"
          @clear="events = []"
          @clear-signals="signals = []"
          @flush="pane?.flush()"
        />
        <CodePanel class="xl:col-start-1" :doc="props.doc" :values="changed" :media-id="selected?.id ?? null" :analytics="analytics" />
      </div>
    </CatalogStatus>
    <ExamplesList v-if="props.doc.examples.length > 0" :doc="props.doc" @apply="workbench.applyExample" />
    <ReferenceTables :doc="props.doc" />
  </div>
</template>
