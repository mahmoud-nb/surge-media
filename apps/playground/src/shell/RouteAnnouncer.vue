<script setup lang="ts">
/**
 * Annonce du changement de page aux lecteurs d'écran (comme `<NuxtRouteAnnouncer>`) : région polie, remplie après
 * chaque navigation (pas au premier chargement, que le lecteur d'écran annonce déjà).
 */
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from '../i18n'

const props = defineProps<{ title: string }>()
const { t } = useI18n()
const router = useRouter()
const message = ref('')
let first = true

router.afterEach(() => {
  if (first) {
    first = false
    return
  }
  message.value = ''
})

watch(() => props.title, (title) => {
  if (!first) message.value = t('a11y.pageLoaded', { title })
})
</script>

<template>
  <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">
    {{ message }}
  </p>
</template>
