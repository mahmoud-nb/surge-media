<script setup lang="ts">
/**
 * Recette « Aperçu pendant le chargement » (architecture-integrations.md § 11, IN-4) : pour une image de la démo, ce
 * que voit le visiteur avant l'arrivée du fichier dans chaque mode (couleur, ThumbHash, aucun), le poids ajouté au
 * HTML, puis l'image finale. Chaque mode ouvre l'atelier de SmImage avec la propriété `placeholder`.
 */
import { ArrowRight } from '@lucide/vue'
import { cssText, formatBytes, type PlaceholderMode, placeholderStyle } from '@surge-media/client'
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
const { selectedId, media } = useSelection(() => state.value.items, item => item.placeholder !== null)

const MODES: readonly PlaceholderMode[] = ['color', 'thumbhash', 'none']

const ratio = computed(() => media.value?.width && media.value.height ? `${media.value.width} / ${media.value.height}` : '4 / 3')

/** Fond de chaque mode et poids de son style en ligne dans le HTML. */
const previews = computed(() => {
  const current = media.value
  if (!current) return []
  return MODES.map((mode) => {
    const style = placeholderStyle(current, mode)
    const bytes = new TextEncoder().encode(cssText(style)).length
    return { mode, style, weight: bytes ? formatBytes(bytes, locale.value) : t('placeholders.noWeight') }
  })
})

function workbenchLink(mode: PlaceholderMode) {
  const query = encodeQuery(DOCS['sm-image']!, { mediaId: media.value?.id ?? null, scenario: null, props: { placeholder: mode } })
  return { name: 'images', params: { locale: locale.value, component: 'sm-image' }, query }
}
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>{{ t('placeholders.points.server') }}</li>
      <li>{{ t('placeholders.points.default') }}</li>
      <li>{{ t('placeholders.points.removed') }}</li>
    </ul>
  </UiPageHeader>

  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div v-if="media" class="space-y-10">
      <div class="max-w-sm">
        <MediaPicker v-model="selectedId" :items="state.items" kind="image" />
      </div>

      <p v-if="!media.placeholder" class="max-w-3xl rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground" role="status">
        {{ t('placeholders.missing') }}
      </p>

      <section :aria-labelledby="`${baseId}-before`">
        <h2 :id="`${baseId}-before`" class="text-xl font-semibold tracking-tight">
          {{ t('placeholders.before') }}
        </h2>
        <p class="mt-2 max-w-3xl text-muted-foreground">
          {{ t('placeholders.beforeText') }}
        </p>
        <ul class="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] items-start gap-6">
          <li v-for="preview in previews" :key="`${media.id}:${preview.mode}`" class="space-y-2">
            <div
              class="bg-checker w-full overflow-hidden rounded-lg border border-border"
              :style="{ aspectRatio: ratio }"
              aria-hidden="true"
            >
              <div class="size-full" :style="preview.style" />
            </div>
            <h3 class="font-semibold">
              {{ t(`placeholders.modes.${preview.mode}.title`) }}
            </h3>
            <p class="text-sm text-muted-foreground">
              {{ t(`placeholders.modes.${preview.mode}.text`) }}
            </p>
            <p class="text-sm">
              {{ t('placeholders.weight', { weight: preview.weight }) }}
            </p>
            <RouterLink
              :to="workbenchLink(preview.mode)"
              class="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2"
            >
              {{ t('placeholders.open', { mode: t(`placeholders.modes.${preview.mode}.title`) }) }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </section>

      <section :aria-labelledby="`${baseId}-after`" class="max-w-xl">
        <h2 :id="`${baseId}-after`" class="text-xl font-semibold tracking-tight">
          {{ t('placeholders.after') }}
        </h2>
        <p class="mt-2 text-muted-foreground">
          {{ t('placeholders.afterText') }}
        </p>
        <SmImage :key="media.id" :media="media" class="mt-4 rounded-lg" sizes="(min-width: 1024px) 576px, 100vw" />
      </section>
    </div>
  </CatalogStatus>
</template>
