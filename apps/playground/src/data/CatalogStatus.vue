<script setup lang="ts">
/**
 * État d'une liste du catalogue : chargement (annoncé), erreur (alerte, nouvel essai automatique avec décompte
 * si le serveur ne répond pas, bouton « Réessayer »), liste vide (sauf `allowEmpty` : composant sans média, comme
 * SmUploader) ; sinon le contenu (emplacement par défaut).
 * Le décompte n'est pas dans la région live : il n'est pas relu chaque seconde.
 */
import { LoaderCircle, RefreshCw } from '@lucide/vue'
import { useI18n } from '../i18n'
import UiAlert from '../ui/UiAlert.vue'
import UiButton from '../ui/UiButton.vue'
import type { CatalogEntry } from './catalog'

defineProps<{
  state: CatalogEntry
  message: string | null
  allowEmpty?: boolean
}>()
defineEmits<{ retry: [] }>()

const { t } = useI18n()
</script>

<template>
  <p v-if="state.status === 'loading'" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
    <LoaderCircle class="size-4 animate-spin" aria-hidden="true" />
    {{ t('catalog.loading') }}
  </p>
  <UiAlert v-else-if="state.status === 'error'" variant="error">
    <p role="alert">
      {{ state.unreachable ? t('catalog.unreachable') : t('catalog.error', { message: message ?? '' }) }}
    </p>
    <p v-if="state.retryIn !== null" class="text-muted-foreground">
      {{ t('catalog.retryIn', { seconds: state.retryIn }) }}
    </p>
    <UiButton variant="outline" size="sm" @click="$emit('retry')">
      <RefreshCw aria-hidden="true" />
      {{ t('catalog.retry') }}
    </UiButton>
  </UiAlert>
  <p v-else-if="state.items.length === 0 && !allowEmpty" class="text-sm text-muted-foreground">
    {{ t('catalog.empty') }}
  </p>
  <slot v-else />
</template>
