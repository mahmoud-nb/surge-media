<script setup lang="ts">
import { SmAudio, SmMedia, SmThumbnail } from '@surge-media/vue'
import { computed } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import MediaPicker from '../data/MediaPicker.vue'
import { useMediaCatalog } from '../data/catalog'
import { useSelection } from '../data/use-selection'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/**
 * Sons : lecteur natif avec pochette et transcription synchronisée (au départ, le premier son qui a des pistes),
 * le même sans pochette ni transcription (SmMedia), vignettes. En attendant l'atelier de SmAudio (PG-3).
 */
const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('audio')
const { selectedId, media } = useSelection(() => state.value.items, item => item.textTracks.length > 0)
const other = computed(() => state.value.items.find(item => item.id !== media.value?.id) ?? media.value)
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div class="max-w-md">
      <MediaPicker v-model="selectedId" :items="state.items" kind="audio" />
    </div>
    <div v-if="media" class="mt-8 grid max-w-3xl gap-6">
      <figure class="space-y-2">
        <SmAudio :key="media.id" :media="media" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.audio') }}
        </figcaption>
      </figure>
      <figure v-if="other" class="space-y-2">
        <SmMedia :key="other.id" :media="other" :cover="false" :transcript="false" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.audioPlain') }}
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
