<script setup lang="ts">
/**
 * État du service des webhooks, affiché en tête de la liste et de la fiche : webhooks coupés (réglage de l'exploitant
 * ou démo), clé de chiffrement absente (création et rotation impossibles, secrets existants illisibles). Rien quand
 * tout fonctionne.
 */
defineProps<{
  service: { enabled: boolean, disabledBy: 'setting' | 'demo' | null, keyMissing: boolean }
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="!service.enabled || service.keyMissing" class="grid gap-3">
    <UiAlert v-if="!service.enabled" variant="warning" :title="t('webhooks.service.offTitle')">
      {{ service.disabledBy === 'demo' ? t('webhooks.service.demo') : t('webhooks.service.setting') }}
    </UiAlert>
    <UiAlert v-else-if="service.keyMissing" variant="warning" :title="t('webhooks.service.keyTitle')">
      {{ t('webhooks.service.key') }}
    </UiAlert>
  </div>
</template>
