<script setup lang="ts">
import { SmImage, SmPicture } from '@surge-media/vue'
import CatalogStatus from '../data/CatalogStatus.vue'
import { useMediaCatalog } from '../data/catalog'
import { useSelection } from '../data/use-selection'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

/** Image privée : liste lue avec un jeton délégué, URL signées renouvelées par le client. */
const { t } = useI18n()
const { state, message, reload } = useMediaCatalog('image', { visibility: 'private', credential: 'delegated' })
const { media } = useSelection(() => state.value.items)
</script>

<template>
  <UiPageHeader />
  <CatalogStatus :state="state" :message="message" @retry="reload">
    <div v-if="media" class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-6">
      <figure class="space-y-2">
        <SmImage :media="media" sizes="(min-width: 1100px) 520px, 100vw" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.private') }}
        </figcaption>
      </figure>
      <figure class="space-y-2">
        <SmPicture :media="media" aspect="4/3" sizes="(min-width: 1100px) 520px, 100vw" />
        <figcaption class="text-sm text-muted-foreground">
          {{ t('scenarios.demos.picture') }}
        </figcaption>
      </figure>
    </div>
  </CatalogStatus>
</template>
