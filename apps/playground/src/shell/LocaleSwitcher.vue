<script setup lang="ts">
/**
 * Choix de la langue : un lien par langue vers la même page (`/fr/…`, `/en/…`), nommé dans sa propre langue
 * (`lang`, `hreflang`). Le choix est gardé pour la redirection de `/`.
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { CATALOGS, LOCALES, rememberLocale, useI18n, type Locale } from '../i18n'

const { t, locale } = useI18n()
const route = useRoute()

const links = computed(() => LOCALES.map(code => ({
  code,
  name: CATALOGS[code].locale[code],
  to: { name: route.name ?? 'home', params: { ...route.params, locale: code }, query: route.query, hash: route.hash },
})))

function choose(code: Locale) {
  rememberLocale(code)
}
</script>

<template>
  <nav :aria-label="t('locale.label')">
    <ul class="inline-flex rounded-lg border border-border bg-muted p-0.5">
      <li v-for="link in links" :key="link.code">
        <RouterLink
          :to="link.to"
          :lang="link.code"
          :hreflang="link.code"
          :aria-current="link.code === locale ? 'true' : undefined"
          class="flex h-8 min-w-9 items-center justify-center rounded-md border border-transparent px-2 text-xs font-semibold text-muted-foreground uppercase transition-colors hover:text-foreground aria-[current=true]:border-input aria-[current=true]:bg-surface aria-[current=true]:text-foreground aria-[current=true]:shadow-xs"
          @click="choose(link.code)"
        >
          <span aria-hidden="true">{{ link.code }}</span>
          <span class="sr-only">{{ link.name }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>
