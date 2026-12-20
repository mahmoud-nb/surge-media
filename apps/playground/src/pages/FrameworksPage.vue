<script setup lang="ts">
/**
 * Page « Frameworks » (architecture-integrations.md § 11, IN-4) : configuration de Nuxt Image, Next.js et Astro avec
 * les valeurs de la démo et un média réel du catalogue. Sans aperçu exécuté : chaque framework demande son propre
 * serveur. Le site documente le détail (largeurs, politiques, médias privés).
 */
import { ArrowRight, ExternalLink } from '@lucide/vue'
import { computed, ref } from 'vue'
import { websiteUrl } from '../config'
import { useMediaCatalog } from '../data/catalog'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiPageHeader from '../ui/UiPageHeader.vue'
import UiTabs from '../ui/UiTabs.vue'
import { type Framework, FRAMEWORK_LABELS, frameworkSnippets, FRAMEWORKS } from './framework-snippets'
import InstallTabs from './InstallTabs.vue'

const { t, locale } = useI18n()
const { state } = useMediaCatalog('image', { visibility: 'public' })

const framework = ref<Framework>('nuxt')
const items = FRAMEWORKS.map(value => ({ value, label: FRAMEWORK_LABELS[value] }))
const mediaId = computed(() => state.value.items[0]?.id ?? null)
const snippets = computed(() => Object.fromEntries(FRAMEWORKS.map(value => [value, frameworkSnippets(value, mediaId.value, t)])) as Record<Framework, ReturnType<typeof frameworkSnippets>>)

const SECTION = 'scroll-mt-20 space-y-4'
const HEADING = 'text-xl font-semibold tracking-tight'
const TEXT = 'max-w-3xl text-muted-foreground'
const LINK = 'inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-2'
</script>

<template>
  <div class="max-w-4xl">
    <UiPageHeader>
      <ul class="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{{ t('frameworks.points.keep') }}</li>
        <li>{{ t('frameworks.points.scale') }}</li>
        <li>{{ t('frameworks.points.noPreview') }}</li>
      </ul>
    </UiPageHeader>

    <div class="space-y-12">
      <section id="install" :class="SECTION" aria-labelledby="frameworks-install">
        <h2 id="frameworks-install" :class="HEADING">
          {{ t('frameworks.install.title') }}
        </h2>
        <p :class="TEXT">
          {{ t('frameworks.install.text') }}
        </p>
        <InstallTabs name="@surge-media/client" />
      </section>

      <section id="setup" :class="SECTION" aria-labelledby="frameworks-setup">
        <h2 id="frameworks-setup" :class="HEADING">
          {{ t('frameworks.setup.title') }}
        </h2>
        <UiTabs v-model="framework" :items="items" :label="t('frameworks.setup.tabs')">
          <template v-for="value in FRAMEWORKS" :key="value" #[value]>
            <div class="space-y-4 pt-4">
              <p :class="TEXT">
                {{ t(`frameworks.setup.${value}`) }}
              </p>
              <UiCodeBlock
                v-for="block in snippets[value]"
                :key="block.file"
                :code="block.code"
                :language="block.language"
                :label="t('install.regionWith', { file: block.file ?? '', detail: FRAMEWORK_LABELS[value] })"
              />
            </div>
          </template>
        </UiTabs>
      </section>

      <section id="next" :class="SECTION" aria-labelledby="frameworks-next">
        <h2 id="frameworks-next" :class="HEADING">
          {{ t('frameworks.next.title') }}
        </h2>
        <ul class="space-y-2">
          <li>
            <a :href="websiteUrl(locale, 'reference/image-components/')" :class="LINK">
              {{ t('frameworks.next.docs') }}
              <ExternalLink class="size-4" aria-hidden="true" />
            </a>
          </li>
          <li>
            <RouterLink :to="{ name: 'placeholders', params: { locale } }" :class="LINK">
              {{ t('frameworks.next.placeholders') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
          <li>
            <RouterLink :to="{ name: 'url-builder', params: { locale } }" :class="LINK">
              {{ t('frameworks.next.urlBuilder') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
