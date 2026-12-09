<script setup lang="ts">
import { SmImage } from '@surge-media/vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/** Lecture avec la clé publique seule (médias publics, liste publique du projet). */
const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('image', { credential: 'publishable' })
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="state" :message="message" @retry="reload">
    <p class="mb-6 text-sm text-muted-foreground">
      {{ t('scenarios.demos.public') }}
    </p>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-6">
      <SmImage v-for="item in state.items" :key="item.id" :media="item" aspect="4/3" sizes="(min-width: 1100px) 340px, 100vw" />
    </div>
  </CatalogStatus>
</template>
