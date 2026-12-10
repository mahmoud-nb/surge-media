<script setup lang="ts">
/**
 * Recette « Direction artistique » (§ 6.1) : un `<picture>` qui change de cadrage selon la largeur de la fenêtre
 * (carré sur mobile, 4/3 sur tablette, 21/9 au-delà). Le cadrage actif est montré en direct ; les trois cadrages,
 * côte à côte ; le code ; un lien vers l'atelier de SmPicture avec les mêmes réglages.
 */
import { ArrowRight } from '@lucide/vue'
import { SmImage, SmPicture } from '@surge-media/vue'
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { vueAttribute, vueTag } from '../codegen/format'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import MediaPicker from '../data/MediaPicker.vue'
import { useSelection } from '../data/use-selection'
import { DOCS } from '../docs'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import { encodeQuery } from '../workbench/url-state'

const { t, locale } = useI18n()
const baseId = useId()
const { state, message, reload } = useMediaCatalog('image', { visibility: 'public' })
const { selectedId, media } = useSelection(() => state.value.items, item => item.focalPoint !== null)

const SOURCES = [
  { media: '(max-width: 640px)', aspect: '1' },
  { media: '(max-width: 1024px)', aspect: '4/3' },
]
const ASPECT = '21/9'
const SIZES = '100vw'
const FRAMES = [
  { aspect: '1', label: 'artDirection.frames.mobile' },
  { aspect: '4/3', label: 'artDirection.frames.tablet' },
  { aspect: ASPECT, label: 'artDirection.frames.desktop' },
] as const

// Cadrage actif d'après la fenêtre (mêmes media queries que les sources, dans le même ordre).
const active = ref<string>(ASPECT)
const queries = typeof window === 'undefined' ? [] : SOURCES.map(source => window.matchMedia(source.media))
function update() {
  active.value = SOURCES.find((_, index) => queries[index]?.matches)?.aspect ?? ASPECT
}
onMounted(() => {
  update()
  for (const query of queries) query.addEventListener('change', update)
})
onBeforeUnmount(() => {
  for (const query of queries) query.removeEventListener('change', update)
})
const activeLabel = computed(() => t(FRAMES.find(frame => frame.aspect === active.value)!.label))

const props = { sources: SOURCES, aspect: ASPECT, sizes: SIZES }
const code = computed(() => [
  '<template>',
  vueTag('SmPicture', ['v-if="media"', ':media="media"', ...Object.entries(props).map(([name, value]) => vueAttribute(name, value))]),
  '</template>',
].join('\n'))

const workbenchLink = computed(() => ({
  name: 'images',
  params: { locale: locale.value, component: 'sm-picture' },
  query: encodeQuery(DOCS['sm-picture']!, { mediaId: media.value?.id ?? null, scenario: null, props }),
}))
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>{{ t('artDirection.points.sources') }}</li>
      <li>{{ t('artDirection.points.formats') }}</li>
      <li>{{ t('artDirection.points.resize') }}</li>
    </ul>
  </UiPageHeader>

  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div v-if="media" class="space-y-10">
      <div class="max-w-sm">
        <MediaPicker v-model="selectedId" :items="state.items" kind="image" />
      </div>

      <section :aria-labelledby="`${baseId}-live`" class="space-y-3">
        <h2 :id="`${baseId}-live`" class="text-xl font-semibold tracking-tight">
          {{ t('artDirection.live') }}
        </h2>
        <p class="text-sm text-muted-foreground">
          {{ t('artDirection.active', { frame: activeLabel }) }}
        </p>
        <SmPicture :key="media.id" :media="media" :sources="SOURCES" :aspect="ASPECT" :sizes="SIZES" />
      </section>

      <section :aria-labelledby="`${baseId}-frames`">
        <h2 :id="`${baseId}-frames`" class="mb-4 text-xl font-semibold tracking-tight">
          {{ t('artDirection.frames.title') }}
        </h2>
        <ul class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-6">
          <li v-for="frame in FRAMES" :key="frame.aspect">
            <figure class="space-y-2">
              <SmImage :key="`${media.id}:${frame.aspect}`" :media="media" :aspect="frame.aspect" sizes="(min-width: 1024px) 320px, 100vw" />
              <figcaption class="text-sm text-muted-foreground">
                {{ t(frame.label) }} · <span class="font-mono">{{ frame.aspect }}</span>
              </figcaption>
            </figure>
          </li>
        </ul>
      </section>

      <section :aria-labelledby="`${baseId}-code`" class="space-y-3">
        <h2 :id="`${baseId}-code`" class="text-xl font-semibold tracking-tight">
          {{ t('artDirection.code') }}
        </h2>
        <UiCodeBlock :code="code" language="vue" :label="t('install.region', { file: 'Hero.vue' })" />
        <RouterLink :to="workbenchLink" class="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2">
          {{ t('artDirection.open') }}
          <ArrowRight class="size-4" aria-hidden="true" />
        </RouterLink>
      </section>
    </div>
  </CatalogStatus>
</template>
