<script setup lang="ts">
/**
 * Recette « Médias privés » (§ 6.1) : l'atelier de SmImage sur les images privées de la démo, avec des jetons
 * délégués. Les URL portent une signature et une date d'expiration ; le client demande un nouveau jeton à votre
 * serveur avant qu'elles n'expirent. Le code montre aussi la route du serveur de jetons.
 */
import { PRIVATE_IMAGE_DOC } from '../docs'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'
import WorkbenchView from '../workbench/WorkbenchView.vue'

const { t } = useI18n()
const POINTS = ['private.points.signed', 'private.points.renew', 'private.points.secret'] as const
</script>

<template>
  <UiPageHeader>
    <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li v-for="point in POINTS" :key="point">
        {{ t(point) }}
      </li>
    </ul>
  </UiPageHeader>
  <WorkbenchView :doc="PRIVATE_IMAGE_DOC" />
</template>
