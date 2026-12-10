<script setup lang="ts">
/**
 * Pied de page. En démo (PG15), liens vers les pages légales de la démo publique : même éditeur et même hébergeur,
 * et les fichiers envoyés depuis le playground sont reçus par la démo, dont les conditions s'appliquent.
 */
import { config, isDemo, websiteUrl } from '../config'
import { useI18n } from '../i18n'

const { t, locale } = useI18n()
const demoPage = (path: string) => `${config.baseUrl.replace(/\/$/, '')}/${path}`
const legalLinks = [
  { key: 'footer.legal', path: 'legal' },
  { key: 'footer.privacyPolicy', path: 'privacy' },
  { key: 'footer.terms', path: 'terms' },
] as const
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
    <template v-if="isDemo && config.baseUrl">
      <p class="mt-2">
        {{ t('footer.demoTerms') }}
      </p>
      <nav :aria-label="t('footer.legalLabel')" class="mt-3">
        <ul class="flex flex-wrap gap-x-4 gap-y-1">
          <li v-for="link in legalLinks" :key="link.path">
            <a :href="demoPage(link.path)" class="underline underline-offset-4 hover:text-foreground">{{ t(link.key) }}</a>
          </li>
        </ul>
      </nav>
    </template>
  </footer>
</template>
