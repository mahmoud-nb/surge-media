<script setup lang="ts">
/**
 * Statistiques de diffusion (architecture-analytics § 9.1) : tout compte qui lit au moins un espace. Masquée quand
 * NUXT_ANALYTICS_ENABLED=off (lien retiré de la barre latérale, message ici).
 */
definePageMeta({ layout: 'admin' })

const { t } = useI18n()
const { spaces, available } = useAnalyticsSpaces()
useSeoMeta({ title: () => t('stats.meta.title') })
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <AdminPageHeader :title="t('stats.title')" :description="t('stats.description')" />
    <AdminStatsView v-if="available" />
    <UiAlert v-else-if="spaces && !spaces.enabled" variant="info" :title="t('stats.disabledTitle')">
      {{ t('stats.disabledText') }}
    </UiAlert>
    <UiAlert v-else-if="spaces" variant="info">
      {{ t('stats.noSpace') }}
    </UiAlert>
  </div>
</template>
