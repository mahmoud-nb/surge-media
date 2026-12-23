<script setup lang="ts">
/**
 * Actions sur les dossiers : en créer un dans le dossier affiché, renommer, déplacer ou supprimer ce dossier. Supprimer remonte
 * d'abord son contenu dans le parent : aucun média n'est supprimé. Il faut un jeton délégué avec `media:write` ; le
 * serveur reste seul juge, son refus est écrit dans la fenêtre. Aucun `<form>` : le composant peut être posé dans
 * celui de l'application (HTML interdit un formulaire dans un autre).
 */
import { errorMessage, folderDescendants, folderMoveTargets, folderPath, folderPathLabel, isSurgeApiError, VISUALLY_HIDDEN } from '@surge-media/client'
import { computed, nextTick, ref, useId } from 'vue'
import { useModalDialog } from '../composables/dialog'
import type { UseFoldersResult } from '../composables/folders'
import { useSurgeMedia } from '../context'
import { ICON_COMPONENTS } from '../icons'

type Action = 'create' | 'rename' | 'move' | 'remove'

const props = withDefaults(defineProps<{
  /** Résultat de `useFolders()`, partagé avec le fil d'Ariane. */
  folders: UseFoldersResult
  /** Dossier de départ : ni renommé, ni déplacé, ni supprimé (la racine par défaut). */
  root?: string | null
  /** Nom du départ, comme pour le fil d'Ariane. */
  rootLabel?: string
}>(), {
  root: null,
  rootLabel: undefined,
})

const emit = defineEmits<{
  /** Action terminée : son nom et le dossier concerné. */
  change: [action: Action, id: string]
}>()

/** Dossier affiché ; null : la racine. Passe au parent après une suppression. */
const folder = defineModel<string | null>({ default: null })

const ACTIONS = [['create', 'folder-plus'], ['rename', 'pencil'], ['move', 'folder-input'], ['remove', 'trash']] as const
const NAME_MAX_LENGTH = 100
/** Valeur de la racine dans la liste des destinations. */
const ROOT = ''

const { locale, t } = useSurgeMedia()
const id = useId()
const element = ref<HTMLElement | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const action = ref<Action | null>(null)
const name = ref('')
const destination = ref('')
const invalid = ref(false)
const error = ref<string | null>(null)
const pending = ref(false)
const announcement = ref('')
const opened = computed(() => action.value !== null)
useModalDialog(dialog, opened)

const tree = computed(() => props.folders.tree.value)
/** Dossier affiché, celui de départ par défaut. */
const shown = computed(() => folder.value ?? props.root)
const current = computed(() => (shown.value !== null && shown.value !== props.root ? tree.value.byId.get(shown.value) : undefined))
const available = computed(() => ACTIONS.filter(([key]) => key === 'create' || current.value))
const nameOf = (id: string | null) => {
  const known = id === null ? undefined : tree.value.byId.get(id)
  return id === props.root ? props.rootLabel ?? known?.name ?? t('folders.root') : known?.name ?? t('folders.root')
}
const parent = computed(() => current.value?.parentId ?? props.root)
const texts = computed(() => ({
  name: current.value?.name ?? '',
  parent: nameOf(action.value === 'create' ? shown.value : parent.value),
}))

/** Destinations : jamais hors du dossier de départ. */
const destinations = computed(() => {
  if (action.value !== 'move' || !current.value) return []
  const inside = props.root === null ? null : folderDescendants(tree.value, props.root)
  return folderMoveTargets(tree.value, current.value.id)
    .filter(target => !inside || (target !== null && inside.has(target.id)))
    .map(target => ({ value: target?.id ?? ROOT, label: !target || target.id === props.root ? nameOf(target?.id ?? null) : pathLabel(target.id) }))
})

function pathLabel(id: string): string {
  if (props.root === null) return folderPathLabel(tree.value, id)
  const path = folderPath(tree.value, id)
  return path.slice(path.findIndex(step => step.id === props.root)).map(step => step.name).join(' / ')
}

function open(next: Action) {
  name.value = next === 'rename' ? current.value?.name ?? '' : ''
  invalid.value = false
  error.value = null
  announcement.value = ''
  action.value = next
  destination.value = destinations.value[0]?.value ?? ROOT
}

function close() {
  if (!pending.value) action.value = null
}

/** Exécute l'action ; rend le dossier concerné et le texte à annoncer. */
async function run(kind: Action): Promise<{ id: string, done: string }> {
  const { folders } = props
  if (kind === 'create') {
    const created = await folders.create(name.value.trim(), shown.value)
    return { id: created.id, done: t('folders.create.done', { name: created.name }) }
  }
  const { id, name: previous } = current.value!
  if (kind === 'rename') return { id, done: t('folders.rename.done', { name: (await folders.rename(id, name.value.trim())).name }) }
  if (kind === 'move') {
    const target = destination.value || null
    await folders.move(id, target)
    return { id, done: t('folders.move.done', { name: previous, parent: nameOf(target) }) }
  }
  const above = parent.value
  await folders.remove(id)
  folder.value = above
  return { id, done: t('folders.remove.done', { name: previous }) }
}

async function submit() {
  const kind = action.value
  if (!kind || pending.value) return
  invalid.value = (kind === 'create' || kind === 'rename') && name.value.trim() === ''
  if (invalid.value) {
    dialog.value?.querySelector('input')?.focus()
    return
  }
  pending.value = true
  error.value = null
  try {
    const { id, done } = await run(kind)
    action.value = null
    announcement.value = done
    emit('change', kind, id)
    await nextTick()
    // Le bouton « Supprimer » a pu disparaître avec le dossier : le focus revient au premier bouton, toujours là.
    if (kind === 'remove') element.value?.querySelector<HTMLElement>('button')?.focus()
  }
  catch (cause) {
    error.value = errorMessage(isSurgeApiError(cause) ? cause.code : 'UNKNOWN', locale.value)
  }
  finally {
    pending.value = false
  }
}

/** Entrée valide la saisie, sauf celle qui termine une composition (clavier japonais, chinois…). */
function onEnter(event: KeyboardEvent) {
  if (!event.isComposing) void submit()
}
</script>

<template>
  <div ref="element" class="sm-folder-actions">
    <button v-for="[key, icon] in available" :key="key" type="button" class="sm-button" aria-haspopup="dialog" @click="open(key)">
      <component :is="ICON_COMPONENTS[icon]" />
      {{ t(`folders.${key}.action`) }}
    </button>
    <span role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>

    <dialog
      ref="dialog"
      class="sm-dialog"
      :aria-labelledby="`${id}-title`"
      :aria-describedby="action === 'move' || action === 'remove' ? `${id}-text` : undefined"
      @cancel.self.prevent="close"
      @close.self="action = null"
    >
      <div v-if="action" class="sm-dialog__body">
        <p :id="`${id}-title`" class="sm-dialog__title">
          {{ t(`folders.${action}.title`, texts) }}
        </p>
        <p v-if="action === 'move' || action === 'remove'" :id="`${id}-text`" class="sm-dialog__text">
          {{ t(`folders.${action}.text`, texts) }}
        </p>
        <div v-if="action === 'create' || action === 'rename'" class="sm-field">
          <label :for="`${id}-name`">{{ t('folders.name') }}</label>
          <input
            :id="`${id}-name`"
            v-model="name"
            class="sm-field__control"
            type="text"
            form=""
            autocomplete="off"
            :maxlength="NAME_MAX_LENGTH"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="invalid ? `${id}-required ${id}-hint` : `${id}-hint`"
            @input="invalid = false"
            @keydown.enter.prevent="onEnter"
          >
          <span v-if="invalid" :id="`${id}-required`" class="sm-field__error">{{ t('folders.nameRequired') }}</span>
          <span :id="`${id}-hint`" class="sm-field__hint">{{ t('folders.nameHint') }}</span>
        </div>
        <div v-else-if="action === 'move' && destinations.length > 0" class="sm-field">
          <label :for="`${id}-destination`">{{ t('folders.destination') }}</label>
          <select :id="`${id}-destination`" v-model="destination" class="sm-field__control" form="">
            <option v-for="target in destinations" :key="target.value" :value="target.value">
              {{ target.label }}
            </option>
          </select>
        </div>
        <p v-else-if="action === 'move'" class="sm-dialog__text">
          {{ t('folders.move.none') }}
        </p>
        <p v-if="error" class="sm-field__error" role="alert">
          {{ error }}
        </p>
        <div class="sm-dialog__actions">
          <button type="button" class="sm-button" @click="close">
            {{ t('folders.cancel') }}
          </button>
          <button
            v-if="action !== 'move' || destinations.length > 0"
            type="button"
            class="sm-button"
            :class="action === 'remove' ? 'sm-button--danger' : 'sm-button--primary'"
            :aria-disabled="pending ? 'true' : undefined"
            @click="submit"
          >
            {{ t(`folders.${action}.submit`) }}
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>
