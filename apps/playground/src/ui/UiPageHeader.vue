<script setup lang="ts">
/** En-tête d'une page : titre (h1) et description, ceux de la route. */
import { useRoute } from 'vue-router'
import { useI18n } from '../i18n'

const route = useRoute()
const { t } = useI18n()
</script>

<template>
  <header class="mb-8 max-w-3xl">
    <h1 class="text-3xl font-semibold tracking-tight">
      {{ route.meta.title ? t(route.meta.title) : '' }}
    </h1>
    <p v-if="route.meta.description" class="mt-2 text-muted-foreground">
      {{ t(route.meta.description) }}
    </p>
    <slot />
  </header>
</template>
