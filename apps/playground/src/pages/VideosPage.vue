<script setup lang="ts">
import { SmMedia, SmThumbnail, SmVideo } from '@surge-media/vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import MediaPicker from '../data/MediaPicker.vue'
import { useMediaCatalog } from '../data/catalog'
import { useSelection } from '../data/use-selection'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/** Scénarios des vidéos, en attendant l'atelier de SmVideo (PG-2, PG-3). */
const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('video')
const { selectedId, media } = useSelection(() => state.value.items)
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div class="max-w-md">
      <MediaPicker v-model="selectedId" :items="state.items" kind="video" />
    </div>
    <div v-if="media" class="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-6">
      <figure class="space-y-2">
        <SmVideo :key="media.id" :media="media" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.video') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmMedia :key="media.id" :media="media" lazy :poster-width="640" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.lazy') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmVideo :key="media.id" :media="media" ambient label="" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.ambient') }}
        </figcaption>
      </figure>
    </div>
    <h2 class="mt-10 mb-3 text-lg font-semibold">
      {{ t('scenarios.demos.thumbnails') }}
    </h2>
    <div class="flex flex-wrap gap-3">
      <SmThumbnail v-for="item in state.items" :key="item.id" :media="item" :size="120" />
    </div>
  </CatalogStatus>
</template>
