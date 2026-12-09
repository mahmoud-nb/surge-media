<script setup lang="ts">
import { websiteUrl } from '../config'
import { useI18n } from '../i18n'

const { t, locale } = useI18n()
</script>

<template>
  <footer class="border-t border-border px-4 py-8 text-sm text-muted-foreground sm:px-6">
    <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <p>{{ t('footer.libraries') }}</p>
      <a :href="websiteUrl(locale, 'license/')" class="underline-offset-4 hover:text-foreground hover:underline">{{ t('footer.license') }}</a>
    </div>
    <p class="mt-2">
      {{ t('footer.privacy') }}
    </p>
  </footer>
</template>
