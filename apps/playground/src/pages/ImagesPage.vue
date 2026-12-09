<script setup lang="ts">
import { SmImage, SmPicture, SmThumbnail } from '@surge-media/vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import MediaPicker from '../data/MediaPicker.vue'
import { useMediaCatalog } from '../data/catalog'
import { useSelection } from '../data/use-selection'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/** Scénarios d'E1 (images), en attendant l'atelier de SmImage et SmPicture (PG-2, PG-3). */
const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('image', { visibility: 'public' })
const { selectedId, media } = useSelection(() => state.value.items)
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div class="max-w-md">
      <MediaPicker v-model="selectedId" :items="state.items" kind="image" />
    </div>
    <div v-if="media" class="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-6">
      <figure class="space-y-2">
        <SmImage :media="media" sizes="(min-width: 1100px) 520px, 100vw" priority />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.fluid') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmImage :media="media" :width="320" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.fixed') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmImage :media="media" aspect="16/9" sizes="(min-width: 1100px) 520px, 100vw" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.aspect') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <div class="size-60 overflow-hidden rounded-lg">
          <SmImage :media="media" object-fit="cover" :aspect="1" sizes="240px" :widths="[240, 480, 720]" />
        </div>
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.cover') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmPicture :media="media" sizes="(min-width: 1100px) 520px, 100vw" :sources="[{ media: '(max-width: 640px)', aspect: 1 }]" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.picture') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmImage :media="media" preset="preview" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.preset') }}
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
