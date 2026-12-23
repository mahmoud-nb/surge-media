<script setup lang="ts">
/**
 * Page d'un genre de média (§ 6.2) : en-tête du composant (nom, résumé, paquet et version, source), sélecteur
 * des composants de la page, puis l'atelier. Adresse : `/fr/images/sm-picture?media=…&aspect=…`.
 */
import { ExternalLink } from '@lucide/vue'
import UiAlert from '../ui/UiAlert.vue'
import { computed, onBeforeUnmount, watchEffect } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { config, isDemo, REPOSITORY_URL } from '../config'
import { DOCS, PAGE_COMPONENTS, type WorkbenchPage } from '../docs'
import { pageDetail } from '../head'
import { useI18n } from '../i18n'
import UiBadge from '../ui/UiBadge.vue'
import WorkbenchView from '../workbench/WorkbenchView.vue'

const props = defineProps<{ page: WorkbenchPage }>()

const route = useRoute()
const { t, locale } = useI18n()

const slugs = computed<readonly string[]>(() => PAGE_COMPONENTS[props.page])
const doc = computed(() => {
  const requested = typeof route.params.component === 'string' ? route.params.component : ''
  return DOCS[slugs.value.includes(requested) ? requested : slugs.value[0]!]!
})
const docs = computed(() => slugs.value.map(slug => DOCS[slug]!))
const sourceUrl = computed(() => `${REPOSITORY_URL}/blob/main/packages/vue/src/components/${doc.value.name}.vue`)
const version = config.versions.vue

watchEffect(() => (pageDetail.value = doc.value.name))
onBeforeUnmount(() => (pageDetail.value = null))
</script>

<template>
  <header class="mb-8 max-w-3xl">
    <p class="text-sm font-medium text-primary">
      {{ route.meta.title ? t(route.meta.title) : '' }}
    </p>
    <h1 class="mt-1 font-mono text-3xl font-semibold tracking-tight">
      {{ doc.name }}
    </h1>
    <p class="mt-2 text-muted-foreground">
      {{ doc.summary[locale] }}
    </p>
    <div class="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <UiBadge>{{ doc.package }} {{ version }}</UiBadge>
      <a :href="sourceUrl" class="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2">
        {{ t('workbench.source') }}
        <ExternalLink class="size-3.5" aria-hidden="true" />
      </a>
    </div>
  </header>

  <nav v-if="docs.length > 1" :aria-label="t('workbench.components')" class="mb-6">
    <ul class="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-muted p-1">
      <li v-for="item in docs" :key="item.slug">
        <RouterLink
          :to="{ name: props.page, params: { component: item.slug }, query: route.query.media ? { media: route.query.media } : {} }"
          :aria-current="item.slug === doc.slug ? 'page' : undefined"
          class="inline-flex h-9 items-center rounded-lg px-3 font-mono text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:bg-surface aria-[current=page]:text-foreground aria-[current=page]:shadow-xs"
        >
          {{ item.name }}
        </RouterLink>
      </li>
    </ul>
  </nav>

  <UiAlert v-if="props.page === 'upload'" :variant="isDemo ? 'warning' : 'info'" class="mb-6">
    <p>{{ isDemo ? t('workbench.uploadDemoNotice') : t('workbench.uploadNotice') }}</p>
  </UiAlert>

  <UiAlert v-if="doc.credential === 'manage'" variant="info" class="mb-6">
    <p>{{ isDemo ? t('workbench.browserDemoNotice') : t('workbench.browserNotice') }}</p>
  </UiAlert>

  <UiAlert v-if="doc.credential === 'pick'" variant="info" class="mb-6">
    <p>{{ isDemo ? t('workbench.pickerDemoNotice') : t('workbench.pickerNotice') }}</p>
  </UiAlert>

  <!-- Un atelier par page et par identifiant : en changer repart d'un état neuf (catalogue, réglages de l'aperçu). -->
  <WorkbenchView :key="`${props.page}:${doc.credential}`" :doc="doc" />
</template>
