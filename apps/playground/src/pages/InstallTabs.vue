<script setup lang="ts">
/** Commande d'installation par gestionnaire de paquets (npm, pnpm, yarn) ; le choix reste dans le navigateur. */
import { ref, watch } from 'vue'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiTabs from '../ui/UiTabs.vue'
import { installCommand, PACKAGE_MANAGERS, type PackageManager } from './snippets'

const props = withDefaults(defineProps<{ name?: string }>(), { name: '@surge-media/vue' })

const { t } = useI18n()
const STORAGE_KEY = 'playground-package-manager'

function stored(): PackageManager {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return PACKAGE_MANAGERS.find(item => item === value) ?? 'npm'
  }
  catch {
    return 'npm'
  }
}

const manager = ref<PackageManager>(stored())
watch(manager, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  }
  catch {
    // Stockage refusé : le choix vaut pour la page.
  }
})

const items = PACKAGE_MANAGERS.map(value => ({ value, label: value }))
</script>

<template>
  <UiTabs v-model="manager" :items="items" :label="t('install.managers')">
    <template v-for="item in PACKAGE_MANAGERS" :key="item" #[item]>
      <UiCodeBlock :code="installCommand(item, props.name)" language="bash" :label="t('install.command', { manager: item, name: props.name })" />
    </template>
  </UiTabs>
</template>
