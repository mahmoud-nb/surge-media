<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmImage, SmVideo } from '@surge-media/vue'
import { computed } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/**
 * Replis simulés à partir de vrais médias : gabarit pointant vers un média inexistant (404 → original),
 * original introuvable aussi (état d'erreur), vidéo sans source en préparation ou en échec. Rien n'est envoyé.
 */
const { t } = useI18n()
const images = useMediaCatalog('image', { visibility: 'public' })
const videos = useMediaCatalog('video')

const image = computed(() => images.state.value.items[0] ?? null)
const brokenDerived = computed<Media | null>(() => image.value && {
  ...image.value,
  id: `${image.value.id}-derived`,
  urlTemplate: image.value.urlTemplate?.replace(`/m/${image.value.id}/`, '/m/zzzzzzzzmissing/') ?? null,
})
const broken = computed<Media | null>(() => brokenDerived.value && {
  ...brokenDerived.value,
  id: `${image.value!.id}-broken`,
  url: brokenDerived.value.url.replace(`/m/${image.value!.id}/`, '/m/zzzzzzzzmissing/'),
})
const video = computed(() => videos.state.value.items[0] ?? null)
const pending = computed<Media | null>(() => video.value && {
  ...video.value,
  sources: [],
  processing: { status: 'processing', progress: 0.42, error: null, updatedAt: new Date().toISOString() },
})
const failed = computed<Media | null>(() => video.value && {
  ...video.value,
  sources: [],
  processing: { status: 'failed', progress: null, error: 'CONVERSION_FAILED', updatedAt: new Date().toISOString() },
})
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="images.state.value" :message="images.message.value" @retry="images.reload">
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-6">
      <figure v-if="brokenDerived" class="space-y-2">
        <SmImage :media="brokenDerived" :width="320" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.brokenDerived') }}
        </figcaption>
      </figure>
      <figure v-if="broken" class="space-y-2">
        <SmImage :media="broken" :width="320" :aspect="3 / 2" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.broken') }}
        </figcaption>
      </figure>
      <figure v-if="pending" class="space-y-2">
        <SmVideo :media="pending" :watch="false" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.pending') }}
        </figcaption>
      </figure>
      <figure v-if="failed" class="space-y-2">
        <SmVideo :media="failed" :watch="false" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.failed') }}
        </figcaption>
      </figure>
    </div>
  </CatalogStatus>
</template>
