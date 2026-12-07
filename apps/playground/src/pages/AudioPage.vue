<script setup lang="ts">
import { SmAudio, SmMedia, SmThumbnail } from '@surge-media/vue'
import { computed } from 'vue'
import { usePlaygroundText } from '../messages'
import { locale } from '../state'
import { useProjectMedia } from '../use-project-media'

/**
 * Sons du projet : lecteur natif avec pochette et transcription synchronisée (premier son qui a des pistes), sans
 * transcription ni pochette, aiguillage par SmMedia, vignettes (pochette avec pastille, sinon icône).
 */
const t = usePlaygroundText(locale)
const { items, loading, error } = useProjectMedia('audio')
const media = computed(() => items.value.find(item => item.textTracks.length > 0) ?? items.value[0] ?? null)
const other = computed(() => items.value.find(item => item.id !== media.value?.id) ?? media.value)
</script>

<template>
  <p v-if="loading">
    {{ t('loading') }}
  </p>
  <p v-else-if="error" role="alert">
    {{ t('error', { message: error }) }}
  </p>
  <p v-else-if="!media">
    {{ t('empty') }}
  </p>
  <template v-else>
    <div class="playground-stack">
      <figure>
        <SmAudio :media="media" />
        <figcaption>{{ t('demos.audio') }}</figcaption>
      </figure>
      <figure v-if="other">
        <SmMedia :media="other" :cover="false" :transcript="false" />
        <figcaption>{{ t('demos.audioPlain') }}</figcaption>
      </figure>
    </div>
    <h3>{{ t('demos.thumbnails') }}</h3>
    <div class="playground-row">
      <SmThumbnail v-for="item in items" :key="item.id" :media="item" :size="120" />
    </div>
  </template>
</template>
