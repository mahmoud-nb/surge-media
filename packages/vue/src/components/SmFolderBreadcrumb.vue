<script setup lang="ts">
/**
 * Fil d'Ariane des dossiers : du dossier de départ au dossier affiché, chaque étape intermédiaire étant un bouton. Le dossier
 * affiché porte `aria-current` et peut recevoir le focus (`focus()`), après une navigation qui fait disparaître le
 * bouton utilisé. Arbre : `useFolders()`.
 */
import { folderPath, type FolderTree } from '@surge-media/client'
import { computed, ref } from 'vue'
import { useSurgeMedia } from '../context'

const props = withDefaults(defineProps<{
  tree: FolderTree
  /** Dossier de départ : rien n'est montré au-dessus (la racine par défaut). */
  root?: string | null
  /** Nom du départ ; par défaut celui du dossier de départ, ou « Médias » à la racine. */
  rootLabel?: string
}>(), {
  root: null,
  rootLabel: undefined,
})

/** Dossier affiché ; null : la racine. */
const folder = defineModel<string | null>({ default: null })

const { t } = useSurgeMedia()
const nav = ref<HTMLElement | null>(null)
/** Dossier affiché, celui de départ par défaut. */
const shown = computed(() => folder.value ?? props.root)

const start = computed(() => ({ id: props.root, name: props.rootLabel ?? (props.root ? props.tree.byId.get(props.root)?.name : undefined) ?? t('folders.root') }))
const steps = computed(() => {
  const path = folderPath(props.tree, shown.value)
  return [start.value, ...path.slice(props.root ? path.findIndex(step => step.id === props.root) + 1 : 0)]
})

defineExpose({ focus: () => nav.value?.querySelector<HTMLElement>('[aria-current]')?.focus() })
</script>

<template>
  <nav ref="nav" class="sm-breadcrumb" :aria-label="t('folders.path')">
    <ol class="sm-breadcrumb__list" role="list" style="display: flex; flex-wrap: wrap; margin: 0; padding: 0; list-style: none">
      <li v-for="(step, index) in steps" :key="step.id ?? ''" class="sm-breadcrumb__item" style="display: inline-flex; align-items: center; min-width: 0">
        <span v-if="index > 0" class="sm-breadcrumb__separator" aria-hidden="true">/</span>
        <!-- Dossier inconnu (supprimé, arbre pas encore lu) : le départ reste un bouton, pour en sortir. -->
        <span v-if="step.id === shown" class="sm-breadcrumb__current" aria-current="location" tabindex="-1">{{ step.name }}</span>
        <button v-else type="button" class="sm-breadcrumb__button" @click="folder = step.id">
          {{ step.name }}
        </button>
      </li>
    </ol>
  </nav>
</template>
