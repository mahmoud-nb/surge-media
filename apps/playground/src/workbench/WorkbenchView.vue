<script setup lang="ts">
/**
 * Atelier d'un composant (§ 3.2, PG-2) : aperçu en iframe, panneau des props, inspecteur, code ; puis exemples et
 * référence. Bureau : props à droite, collantes ; plus étroit : props sous l'aperçu (ordre du DOM = ordre de lecture).
 */
import { computed, toRef } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import { usePresetNames } from '../data/presets'
import type { ComponentDoc } from '../docs/schema'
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

const { t } = useI18n()
const doc = toRef(props, 'doc')
// PG3 : clé publique (médias publics) pour l'affichage public, jetons délégués sinon.
const publishable = computed(() => props.doc.credential === 'publishable')
const { state: catalog, message, reload } = useMediaCatalog(() => props.doc.kind, {
  visibility: publishable.value ? 'public' : undefined,
  credential: publishable.value ? 'auto' : 'delegated',
})
const presets = usePresetNames(publishable.value ? 'auto' : 'delegated')
const workbench = useWorkbench(doc)
const { values, props: changed, mediaId, preview, html, resources, events } = workbench

/** Média de l'aperçu : celui de l'adresse s'il existe encore, sinon le premier du catalogue. */
const media = computed(() => catalog.value.items.find(item => item.id === mediaId.value) ?? catalog.value.items[0] ?? null)
const selectedId = computed<string | null>({
  get: () => media.value?.id ?? null,
  set: value => (mediaId.value = value),
})

const request = computed<RenderRequest>(() => ({
  component: props.doc.name,
  props: changed.value,
  media: media.value,
  events: Object.keys(props.doc.events),
  locale: preview.value.locale,
  theme: preview.value.theme,
  background: preview.value.background,
  credential: props.doc.credential,
}))
</script>

<template>
  <div class="space-y-12">
    <CatalogStatus :state="catalog" :message="message" @retry="reload">
      <div class="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <section :aria-label="t('workbench.preview')" class="min-w-0 xl:col-start-1">
          <PreviewPane
            v-model:settings="preview"
            :request="request"
            :title="t('workbench.previewTitle', { name: props.doc.name })"
            @event="workbench.logEvent"
            @rendered="value => (html = value)"
            @resources="value => (resources = value)"
          />
        </section>
        <PropsPanel
          v-model:media-id="selectedId"
          class="xl:sticky xl:top-20 xl:col-start-2 xl:row-span-3 xl:row-start-1 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto"
          :doc="props.doc"
          :values="values"
          :items="catalog.items"
          :presets="presets"
          @set="workbench.set"
          @reset="workbench.reset"
        />
        <InspectorPanel
          class="xl:col-start-1"
          :html="html"
          :resources="resources"
          :events="events"
          :media="media"
          @clear="events = []"
        />
        <CodePanel class="xl:col-start-1" :doc="props.doc" :values="changed" :media-id="media?.id ?? null" />
      </div>
    </CatalogStatus>
    <ExamplesList :doc="props.doc" @apply="workbench.applyExample" />
    <ReferenceTables :doc="props.doc" />
  </div>
</template>
