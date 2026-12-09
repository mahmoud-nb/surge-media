<script setup lang="ts">
/**
 * Navigation sous 1024 px : panneau latéral modal (Reka UI : focus piégé, Échap, retour du focus au bouton).
 * Contient aussi les liens du projet et le thème, masqués dans l'en-tête aux petites largeurs.
 */
import { watch } from 'vue'
import { useRoute } from 'vue-router'
import { DEMO_URL, REPOSITORY_URL, websiteUrl } from '../config'
import { useI18n } from '../i18n'
import UiDialog from '../ui/UiDialog.vue'
import NavTree from './NavTree.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'

const open = defineModel<boolean>('open', { default: false })
const { t, locale } = useI18n()
const route = useRoute()

// Une page choisie ferme le panneau.
watch(() => route.fullPath, () => {
  open.value = false
})
</script>

<template>
  <UiDialog v-model:open="open" side="left" :title="t('header.menu')" :close-label="t('header.closeMenu')">
    <nav :aria-label="t('nav.label')">
      <NavTree />
    </nav>
    <div class="mt-8 space-y-4 border-t border-border pt-6">
      <ul class="space-y-1 text-sm">
        <li><a :href="websiteUrl(locale, 'reference/sdks/')" class="block rounded-lg px-3 py-2 hover:bg-muted">{{ t('header.docs') }}</a></li>
        <li><a :href="DEMO_URL" class="block rounded-lg px-3 py-2 hover:bg-muted">{{ t('header.demo') }}</a></li>
        <li><a :href="REPOSITORY_URL" class="block rounded-lg px-3 py-2 hover:bg-muted">{{ t('header.github') }}</a></li>
      </ul>
      <ThemeSwitcher class="px-3 sm:hidden" />
    </div>
  </UiDialog>
</template>
