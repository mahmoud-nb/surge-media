<script setup lang="ts">
import { useI18n } from '../i18n'
import UiButton from '../ui/UiButton.vue'

const { t, locale } = useI18n()
</script>

<template>
  <div class="mx-auto max-w-xl py-16 text-center">
    <p class="font-mono text-sm text-primary">
      404
    </p>
    <h1 class="mt-2 text-3xl font-semibold tracking-tight">
      {{ t('notFound.title') }}
    </h1>
    <p class="mt-3 text-muted-foreground">
      {{ t('notFound.text') }}
    </p>
    <UiButton class="mt-8" :to="{ name: 'home', params: { locale } }">
      {{ t('notFound.back') }}
    </UiButton>
  </div>
</template>
