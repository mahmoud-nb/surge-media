<script setup lang="ts">
/**
 * Recette « Point d'intérêt et recadrage » (§ 6.1) : une image de la démo, son point d'intérêt marqué sur l'original,
 * puis les recadrages du serveur pour plusieurs rapports. Chaque recadrage ouvre l'atelier de SmImage.
 */
import { ArrowRight } from '@lucide/vue'
import { SmImage } from '@surge-media/vue'
import { computed, useId } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import MediaPicker from '../data/MediaPicker.vue'
import { useSelection } from '../data/use-selection'
import { DOCS } from '../docs'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'
import { encodeQuery } from '../workbench/url-state'

const { t, locale } = useI18n()
const baseId = useId()
const { state, message, reload } = useMediaCatalog('image', { visibility: 'public' })
const { selectedId, media } = useSelection(() => state.value.items, item => item.focalPoint !== null)

const ASPECTS = ['1', '4/3', '16/9', '21/9', '9/16'] as const
const percent = (value: number) => `${Math.round(value * 100)} %`
const focal = computed(() => media.value?.focalPoint ?? null)
const focalText = computed(() => focal.value
  ? t('focalPoint.at', { x: percent(focal.value.x), y: percent(focal.value.y) })
  : t('focalPoint.none'))

function workbenchLink(aspect: string) {
  const query = encodeQuery(DOCS['sm-image']!, { mediaId: media.value?.id ?? null, scenario: null, props: { aspect } })
  return { name: 'images', params: { locale: locale.value, component: 'sm-image' }, query }
}
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>{{ t('focalPoint.points.server') }}</li>
      <li>{{ t('focalPoint.points.admin') }}</li>
      <li>{{ t('focalPoint.points.fallback') }}</li>
    </ul>
  </UiPageHeader>

  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div v-if="media" class="space-y-10">
      <div class="max-w-sm">
        <MediaPicker v-model="selectedId" :items="state.items" kind="image" />
      </div>

      <section :aria-labelledby="`${baseId}-original`" class="grid gap-6 lg:grid-cols-[minmax(0,28rem)_1fr] lg:items-start">
        <figure class="space-y-2">
          <div class="relative">
            <SmImage :key="media.id" :media="media" sizes="(min-width: 1024px) 448px, 100vw" />
            <span
              v-if="focal"
              class="pointer-events-none absolute size-6 -translate-1/2 rounded-full border-2 border-white bg-primary/70 shadow-[0_0_0_2px_rgb(0_0_0/0.5)]"
              :style="{ left: `${focal.x * 100}%`, top: `${focal.y * 100}%` }"
              aria-hidden="true"
            />
          </div>
          <figcaption class="text-sm text-muted-foreground">
            {{ focalText }}
          </figcaption>
        </figure>
        <div>
          <h2 :id="`${baseId}-original`" class="text-xl font-semibold tracking-tight">
            {{ t('focalPoint.original') }}
          </h2>
          <p class="mt-2 text-muted-foreground">
            {{ t('focalPoint.originalText') }}
          </p>
        </div>
      </section>

      <section :aria-labelledby="`${baseId}-crops`">
        <h2 :id="`${baseId}-crops`" class="mb-4 text-xl font-semibold tracking-tight">
          {{ t('focalPoint.crops') }}
        </h2>
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] items-start gap-6">
          <li v-for="aspect in ASPECTS" :key="aspect" class="space-y-2">
            <SmImage :key="`${media.id}:${aspect}`" :media="media" :aspect="aspect" sizes="(min-width: 1024px) 240px, 50vw" />
            <RouterLink
              :to="workbenchLink(aspect)"
              class="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2"
            >
              {{ t('focalPoint.open', { aspect }) }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </section>
    </div>
  </CatalogStatus>
</template>
