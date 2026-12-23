<script setup lang="ts">
/**
 * Sélecteur de médias : le navigateur de médias dans une fenêtre (`v-model:open`) ou dans la page (`inline`), avec un
 * onglet d'envoi si le jeton a `media:upload`. Un seul média : un clic choisit et ferme. Plusieurs : l'application ne
 * reçoit rien avant « Ajouter » ; Annuler et Échap laissent la valeur d'avant. Un clic à côté de la fenêtre ne la ferme
 * pas. **Les propriétés ne sont qu'un affichage** : seul un jeton délégué émis avec `folderId` limite vraiment l'accès.
 */
import {
  type BrowserLayout,
  browserFolder,
  browserRoot,
  DEFAULT_BROWSER_CONTROLS,
  gridKeyTarget,
  hasRunningUploads,
  type Media,
  type MediaKind,
  type MediaListFilters,
  pickerQuery,
  selectionCountText,
  selectionIds,
  type SelectionValue,
  type SurgeApiError,
  type UploadItem,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useBrowserAccess } from '../composables/access'
import { useModalDialog } from '../composables/dialog'
import { useSurgeMedia } from '../context'
import { IconX } from '../icons'
import type { MediaPickerOptions } from './picker-options'
import SmMediaBrowser from './SmMediaBrowser.vue'
import SmUploader from './SmUploader.vue'

const props = withDefaults(defineProps<MediaPickerOptions & {
  /** Dans la page, sans fenêtre : chaque choix est transmis aussitôt. */
  inline?: boolean
  /** Titre de la fenêtre. */
  label?: string
}>(), {
  max: undefined,
  accept: undefined,
  query: undefined,
  upload: true,
  controls: () => DEFAULT_BROWSER_CONTROLS,
  folders: true,
  label: undefined,
})

const emit = defineEmits<{
  /** Choix validé : les médias choisis, dans l'ordre. */
  select: [media: Media[]]
  /** Lecture refusée : médias, dossiers ou étiquettes. */
  error: [error: SurgeApiError]
}>()

defineSlots<{
  /** Contenu d'un média de la liste. */
  item?: (props: { media: Media, selected: boolean }) => unknown
  /** Remplace l'envoi : `<SmUploader v-bind="uploader" details />`, par exemple. */
  upload?: (props: { uploader: UploaderProps }) => unknown
}>()

/** Identifiant choisi (null sans choix), ou liste d'identifiants avec `multiple`. */
const model = defineModel<SelectionValue>({ default: null })
/** Fenêtre ouverte. */
const open = defineModel<boolean>('open', { default: false })

/** Propriétés et écouteurs de l'envoi, à passer à `SmUploader`. */
interface UploaderProps {
  multiple: boolean
  kinds?: MediaKind[]
  visibility?: MediaListFilters['visibility']
  folderId?: string
  onUploaded: (media: Media) => void
  onChange: (items: readonly UploadItem[]) => void
}

type Tab = 'library' | 'upload'
const TABS: readonly Tab[] = ['library', 'upload']

const { t } = useSurgeMedia()
const id = useId()
/** La fenêtre ; un simple bloc avec `inline`, jamais ouvert. */
const frame = ref<HTMLDialogElement | null>(null)
const browser = ref<InstanceType<typeof SmMediaBrowser> | null>(null)
const shown = computed(() => props.inline || open.value)
const modal = computed(() => !props.inline && open.value)
useModalDialog(frame, modal)

const title = computed(() => props.label ?? t(props.multiple ? 'picker.titleMany' : 'picker.title'))
const imposed = computed(() => pickerQuery(props.query, props.accept))
/** Gardés d'une ouverture à l'autre : on revient où l'on était. */
const filters = ref<MediaListFilters>({})
const layout = ref<BrowserLayout>('grid')

// ─── Valeur : dans la fenêtre, un brouillon jusqu'à la validation ───
const draft = ref<SelectionValue>(null)
const value = computed<SelectionValue>({
  get: () => (props.inline ? model.value : draft.value),
  set: (next) => {
    if (props.inline) model.value = next
    else draft.value = next
  },
})
const count = computed(() => selectionIds(value.value).length)
/** Rien n'était choisi avant l'ouverture : on ajoute, au lieu de modifier. */
const adding = ref(true)

function onChange(media: Media[]) {
  if (props.inline) emit('select', media)
  else if (!props.multiple) {
    // Un second clic sur le média déjà choisi le confirme.
    if (media.length > 0) submit(media)
    else close()
  }
}

function submit(media: readonly Media[]) {
  model.value = draft.value
  emit('select', [...media])
  close()
}

function confirm() {
  if (uploading.value && !warned.value) return close()
  if (adding.value && count.value === 0) return
  const before = selectionIds(model.value)
  const after = selectionIds(draft.value)
  if (after.length === before.length && after.every((id, index) => id === before[index])) close()
  else submit(browser.value?.selected ?? [])
}

// ─── Onglet d'envoi ───
const { access } = useBrowserAccess(shown)
const canUpload = computed(() => props.upload && access.value?.upload === true)
const tab = ref<Tab>('library')
/** L'envoi reste en place une fois ouvert : il continue pendant qu'on regarde la liste. */
const visited = ref(false)
const uploading = ref(false)
/** L'utilisateur a été prévenu que fermer interrompt l'envoi. */
const warned = ref(false)

const uploader = computed<UploaderProps>(() => ({
  multiple: props.multiple,
  kinds: imposed.value.kind === undefined ? undefined : [imposed.value.kind].flat(),
  visibility: imposed.value.visibility,
  folderId: browserFolder(filters.value, browserRoot(props.query, access.value ?? undefined)) ?? undefined,
  // La file publie son état juste après : attendre, sinon ce fichier compterait encore comme un envoi en cours.
  onUploaded: media => void nextTick(() => browser.value?.add(media)),
  onChange: (items) => {
    uploading.value = hasRunningUploads(items)
    if (!uploading.value) warned.value = false
  },
}))

function showTab(next: Tab) {
  tab.value = next
  if (next === 'upload') visited.value = true
}

function onTabKey(event: KeyboardEvent) {
  const target = gridKeyTarget(event, TABS.indexOf(tab.value), TABS.length, TABS.length)
  if (target === null) return
  event.preventDefault()
  showTab(TABS[target]!)
  frame.value?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus()
}

// ─── Fermeture et messages ───
const announcement = ref('')
const footer = computed(() => !props.inline && props.multiple)
const message = computed(() => {
  if (warned.value) return t('picker.uploading')
  // Dans la page, le navigateur écrit lui-même le refus quand on le voit.
  return footer.value || tab.value === 'upload' ? browser.value?.notice ?? '' : ''
})
// Le navigateur annonce ses refus, sauf caché par l'onglet d'envoi.
watch(message, (next) => {
  announcement.value = warned.value || tab.value === 'upload' ? next : ''
})

function close() {
  if (uploading.value && !warned.value) warned.value = true
  else open.value = false
}

watch(modal, (opened) => {
  if (!opened) return
  draft.value = model.value
  adding.value = count.value === 0
  tab.value = 'library'
  visited.value = false
  uploading.value = false
  warned.value = false
}, { immediate: true })
</script>

<template>
  <component
    :is="props.inline ? 'div' : 'dialog'"
    ref="frame"
    class="sm-picker"
    :class="props.inline ? 'sm-picker--inline' : 'sm-dialog'"
    :role="props.inline ? 'group' : undefined"
    :aria-label="props.inline ? title : undefined"
    :aria-labelledby="props.inline ? undefined : `${id}-title`"
    @cancel.self.prevent="close"
    @close.self="open = false"
  >
    <template v-if="shown">
      <div v-if="!props.inline" class="sm-picker__header">
        <p :id="`${id}-title`" class="sm-dialog__title" tabindex="-1" autofocus>
          {{ title }}
        </p>
        <button type="button" class="sm-button" :aria-label="t('picker.close')" @click="close">
          <IconX :size="20" />
        </button>
      </div>
      <div v-if="canUpload" class="sm-tabs" role="tablist" :aria-label="t('picker.tabs')" @keydown="onTabKey">
        <button
          v-for="name in TABS"
          :id="`${id}-tab-${name}`"
          :key="name"
          type="button"
          role="tab"
          class="sm-tabs__tab"
          :aria-selected="tab === name"
          :aria-controls="`${id}-${name}`"
          :tabindex="tab === name ? undefined : -1"
          @click="showTab(name)"
        >
          {{ t(`picker.${name}`) }}
        </button>
      </div>
      <div class="sm-picker__body">
        <div v-show="tab === 'library'" :id="`${id}-library`" :role="canUpload ? 'tabpanel' : undefined" :aria-labelledby="canUpload ? `${id}-tab-library` : undefined">
          <SmMediaBrowser
            ref="browser"
            v-model="value"
            v-model:filters="filters"
            v-model:layout="layout"
            :query="imposed"
            :controls="props.controls"
            :folders="props.folders"
            :folder-actions="props.folderActions"
            :selection="props.multiple ? 'multiple' : 'single'"
            :selection-bar="props.inline"
            :max="props.max"
            :preview="props.preview"
            @change="onChange"
            @error="emit('error', $event)"
          >
            <template v-if="$slots.item" #item="scope">
              <slot name="item" v-bind="scope" />
            </template>
          </SmMediaBrowser>
        </div>
        <div v-if="canUpload" v-show="tab === 'upload'" :id="`${id}-upload`" class="sm-picker__upload" role="tabpanel" :aria-labelledby="`${id}-tab-upload`">
          <template v-if="visited">
            <p class="sm-dialog__text">
              {{ t(props.multiple ? 'picker.uploadHelpMany' : 'picker.uploadHelp') }}
            </p>
            <slot name="upload" :uploader="uploader">
              <SmUploader v-bind="uploader" />
            </slot>
          </template>
        </div>
      </div>
      <p v-if="message" class="sm-picker__message">
        {{ message }}
      </p>
      <div v-if="footer" class="sm-picker__footer">
        <p class="sm-browser__count">
          {{ selectionCountText(count, props.max, t) }}
        </p>
        <template v-if="tab === 'library' && browser && (count > 0 || browser.only)">
          <button type="button" class="sm-button" :aria-pressed="browser.only" @click="browser.only = !browser.only">
            {{ t('browser.onlySelected') }}
          </button>
          <button type="button" class="sm-button" @click="browser.clear()">
            {{ t('browser.clearSelection') }}
          </button>
        </template>
        <button type="button" class="sm-button" @click="close">
          {{ t('picker.cancel') }}
        </button>
        <button type="button" class="sm-button sm-button--primary" :aria-disabled="adding && count === 0 ? 'true' : undefined" @click="confirm">
          {{ t(adding ? 'picker.add' : 'picker.confirm', { count }) }}
        </button>
      </div>
      <span role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>
    </template>
  </component>
</template>
