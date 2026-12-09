<script setup lang="ts">
/**
 * Mise en page commune : lien d'évitement, en-tête, bandeau de la démo, navigation latérale (≥ 1024 px) ou
 * panneau mobile, contenu (`main#main`), pied de page, annonce du changement de page.
 */
import { ref } from 'vue'
import { configured, isDemo } from '../config'
import { usePageHead } from '../head'
import { useI18n } from '../i18n'
import AppFooter from '../shell/AppFooter.vue'
import AppHeader from '../shell/AppHeader.vue'
import DemoNotice from '../shell/DemoNotice.vue'
import MobileNav from '../shell/MobileNav.vue'
import NavTree from '../shell/NavTree.vue'
import RouteAnnouncer from '../shell/RouteAnnouncer.vue'
import SkipLink from '../shell/SkipLink.vue'
import UiAlert from '../ui/UiAlert.vue'

const { t } = useI18n()
const title = usePageHead()
const menuOpen = ref(false)
</script>

<template>
  <SkipLink />
  <AppHeader @open-menu="menuOpen = true" />
  <DemoNotice v-if="isDemo" />
  <MobileNav v-model:open="menuOpen" />
  <div class="mx-auto flex w-full max-w-[96rem]">
    <aside class="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 overflow-y-auto border-r border-border px-3 py-6 lg:block">
      <nav :aria-label="t('nav.label')">
        <NavTree />
      </nav>
    </aside>
    <div class="flex min-w-0 flex-1 flex-col">
      <main id="main" tabindex="-1" class="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-10">
        <UiAlert v-if="!configured" variant="warning" class="mb-6">
          <p>{{ isDemo ? t('config.missingDemo') : t('config.missing') }}</p>
        </UiAlert>
        <RouterView />
      </main>
      <AppFooter />
    </div>
  </div>
  <RouteAnnouncer :title="title()" />
</template>
