<script setup lang="ts">
/**
 * Installation et configuration (§ 6.1) : paquet, plugin Vue, identifiant (clé publique ou jetons délégués émis par
 * votre serveur), client sans framework, thème facultatif. Le site explique, le playground montre : renvois vers la
 * documentation pour Nuxt et les concepts.
 */
import { ArrowRight, ExternalLink } from '@lucide/vue'
import { computed } from 'vue'
import { websiteUrl } from '../config'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import InstallTabs from './InstallTabs.vue'
import { clientSnippet, pluginSnippet, THEME_SNIPPET, tokenServerSnippet } from './snippets'

const { t, locale } = useI18n()

const publicPlugin = computed(() => pluginSnippet('publishable', t))
const delegatedPlugin = computed(() => pluginSnippet('delegated', t))
const tokenServer = computed(() => tokenServerSnippet('delegated', t))
const client = computed(() => clientSnippet('publishable'))

const SECTION = 'scroll-mt-20 space-y-4'
const HEADING = 'text-xl font-semibold tracking-tight'
const TEXT = 'max-w-3xl text-muted-foreground'
</script>

<template>
  <div class="max-w-4xl">
    <UiPageHeader />

    <div class="space-y-12">
      <section id="package" :class="SECTION" aria-labelledby="install-package">
        <h2 id="install-package" :class="HEADING">
          {{ t('install.package.title') }}
        </h2>
        <p :class="TEXT">
          {{ t('install.package.text') }}
        </p>
        <InstallTabs />
      </section>

      <section id="plugin" :class="SECTION" aria-labelledby="install-plugin">
        <h2 id="install-plugin" :class="HEADING">
          {{ t('install.plugin.title') }}
        </h2>
        <p :class="TEXT">
          {{ t('install.plugin.text') }}
        </p>
        <UiCodeBlock :code="publicPlugin.code" language="ts" :label="t('install.regionWith', { file: 'main.ts', detail: t('install.credentials.publishable') })" />
      </section>

      <section id="credentials" :class="SECTION" aria-labelledby="install-credentials">
        <h2 id="install-credentials" :class="HEADING">
          {{ t('install.credentials.title') }}
        </h2>
        <dl class="grid gap-4 sm:grid-cols-2">
          <div class="rounded-xl border border-border bg-surface p-4">
            <dt class="font-semibold">
              {{ t('install.credentials.publishable') }}
            </dt>
            <dd class="mt-1 text-sm text-muted-foreground">
              {{ t('install.credentials.publishableText') }}
            </dd>
          </div>
          <div class="rounded-xl border border-border bg-surface p-4">
            <dt class="font-semibold">
              {{ t('install.credentials.delegated') }}
            </dt>
            <dd class="mt-1 text-sm text-muted-foreground">
              {{ t('install.credentials.delegatedText') }}
            </dd>
          </div>
        </dl>
        <p :class="TEXT">
          {{ t('install.credentials.server') }}
        </p>
        <UiCodeBlock :code="delegatedPlugin.code" language="ts" :label="t('install.regionWith', { file: 'main.ts', detail: t('install.credentials.delegated') })" />
        <UiCodeBlock :code="tokenServer.code" language="ts" :label="t('install.region', { file: 'server.ts' })" />
        <p class="text-sm font-medium">
          {{ t('install.credentials.secret') }}
        </p>
      </section>

      <section id="client" :class="SECTION" aria-labelledby="install-client">
        <h2 id="install-client" :class="HEADING">
          {{ t('install.client.title') }}
        </h2>
        <p :class="TEXT">
          {{ t('install.client.text') }}
        </p>
        <InstallTabs name="@surge-media/client" />
        <UiCodeBlock :code="client.code" language="ts" :label="t('install.region', { file: 'media.ts' })" />
      </section>

      <section id="theme" :class="SECTION" aria-labelledby="install-theme">
        <h2 id="install-theme" :class="HEADING">
          {{ t('install.theme.title') }}
        </h2>
        <p :class="TEXT">
          {{ t('install.theme.text') }}
        </p>
        <UiCodeBlock :code="THEME_SNIPPET.code" language="css" :label="t('install.region', { file: 'style.css' })" />
      </section>

      <section id="next" :class="SECTION" aria-labelledby="install-next">
        <h2 id="install-next" :class="HEADING">
          {{ t('install.next.title') }}
        </h2>
        <ul class="space-y-2">
          <li>
            <RouterLink :to="{ name: 'images', params: { locale } }" class="inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-2">
              {{ t('install.next.workbench') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
          <li>
            <RouterLink :to="{ name: 'frameworks', params: { locale } }" class="inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-2">
              {{ t('install.next.frameworks') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
          <li>
            <a :href="websiteUrl(locale, 'reference/framework-integration/')" class="inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-2">
              {{ t('install.next.nuxt') }}
              <ExternalLink class="size-4" aria-hidden="true" />
            </a>
          </li>
          <li>
            <a :href="websiteUrl(locale, 'reference/sdks/')" class="inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-2">
              {{ t('install.next.sdks') }}
              <ExternalLink class="size-4" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
