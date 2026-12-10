<script setup lang="ts">
/**
 * Recette « Clé publique seule » (§ 6.1) : un site sans serveur lit les médias publics du projet avec la clé publique
 * (origines autorisées, lecture seule). Code du plugin et de la galerie, puis la galerie elle-même, sur la démo.
 */
import { SmImage } from '@surge-media/vue'
import { computed } from 'vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import { gallerySnippet, pluginSnippet } from './snippets'

const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('image', { credential: 'publishable' })

const plugin = computed(() => pluginSnippet('publishable', t))
const SIZES = '(min-width: 1100px) 340px, (min-width: 640px) 50vw, 100vw'
const gallery = gallerySnippet(SIZES)
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>{{ t('publishableKey.points.origins') }}</li>
      <li>{{ t('publishableKey.points.public') }}</li>
      <li>{{ t('publishableKey.points.private') }}</li>
    </ul>
  </UiPageHeader>

  <div class="mb-10 grid grid-cols-1 gap-4 xl:grid-cols-2">
    <UiCodeBlock :code="plugin.code" language="ts" :label="t('install.region', { file: 'main.ts' })" />
    <UiCodeBlock :code="gallery" language="vue" :label="t('install.region', { file: 'Gallery.vue' })" />
  </div>

  <section aria-labelledby="public-gallery">
    <h2 id="public-gallery" class="mb-4 text-xl font-semibold tracking-tight">
      {{ t('publishableKey.gallery') }}
    </h2>
    <CatalogStatus :state="state" :message="message" @retry="reload">
      <div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-6">
        <SmImage v-for="item in state.items" :key="item.id" :media="item" aspect="4/3" :sizes="SIZES" />
      </div>
    </CatalogStatus>
  </section>
</template>
