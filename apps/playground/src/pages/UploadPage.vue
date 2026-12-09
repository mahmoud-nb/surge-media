<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { createSurgeMediaContext, SmThumbnail, SmUploader, SURGE_MEDIA_KEY } from '@surge-media/vue'
import { onMounted, provide, shallowRef, useId } from 'vue'
import { config } from '../config'
import { fetchToken } from '../data/clients'
import { locale, useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/**
 * Envoi (phase E2) : un contexte propre à la page, alimenté par des jetons d'envoi (`POST /api/token`,
 * `{ "purpose": "upload" }` : fichiers par jeton et taille plafonnés, dossier imposé si configuré). En démo, un
 * fichier envoyé n'est servi qu'à une session de la démo (DM8) : sa vignette ne s'affiche pas ici (PG14, PG-3).
 */
const { t } = useI18n()
const context = createSurgeMediaContext({
  baseUrl: config.baseUrl,
  projectId: config.projectId,
  locale,
  getToken: () => fetchToken('upload'),
})
provide(SURGE_MEDIA_KEY, context)
onMounted(() => void context.refreshProject())

const uploaded = shallowRef<Media[]>([])
function onUploaded(media: Media) {
  uploaded.value = [media, ...uploaded.value]
}

const directId = useId()
const detailsId = useId()
const resultsId = useId()
</script>

<template>
  <UiPageHeader />
  <section class="mb-10" :aria-labelledby="directId">
    <h2 :id="directId" class="mb-3 text-lg font-semibold">
      {{ t('scenarios.demos.upload') }}
    </h2>
    <SmUploader choose-visibility @uploaded="onUploaded" />
  </section>
  <section class="mb-10" :aria-labelledby="detailsId">
    <h2 :id="detailsId" class="mb-3 text-lg font-semibold">
      {{ t('scenarios.demos.uploadDetails') }}
    </h2>
    <SmUploader details :kinds="['image']" @uploaded="onUploaded" />
  </section>
  <section v-if="uploaded.length > 0" :aria-labelledby="resultsId">
    <h2 :id="resultsId" class="mb-3 text-lg font-semibold">
      {{ t('scenarios.demos.uploaded') }}
    </h2>
    <div class="flex flex-wrap gap-3">
      <SmThumbnail v-for="media in uploaded" :key="media.id" :media="media" :size="120" />
    </div>
  </section>
</template>
