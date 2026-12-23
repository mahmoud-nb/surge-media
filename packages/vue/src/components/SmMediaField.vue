<script setup lang="ts">
/**
 * Champ de formulaire pour des médias : les médias choisis (vignette, nom, ordre, retrait) et un bouton qui ouvre
 * `SmMediaPicker`. La valeur (`v-model`) est un identifiant, ou leur liste avec `multiple` ; `name` ajoute des champs
 * masqués pour un formulaire HTML classique. Un média introuvable reste dans la valeur, signalé, jusqu'à ce que
 * l'utilisateur le retire. L'ordre se change avec des boutons, sans glisser (WCAG 2.5.7). La validation reste à
 * l'application : `required` n'est que montré, `error` écrit son message, et `focus()` y mène.
 */
import {
  DEFAULT_BROWSER_CONTROLS,
  type Media,
  mediaDetails,
  mediaName,
  PLAIN_LIST_STYLE,
  selectionIds,
  type SelectionEntry,
  type SelectionValue,
  selectionValue,
  type SurgeApiError,
  VISUALLY_HIDDEN,
  withKnownMedia,
} from '@surge-media/client'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { muteSignal } from '../composables/analytics'
import { useMediaSelection } from '../composables/selection'
import { useSurgeMedia } from '../context'
import { ICON_COMPONENTS } from '../icons'
import type { MediaPickerOptions } from './picker-options'
import SmMediaPicker from './SmMediaPicker.vue'
import SmThumbnail from './SmThumbnail.vue'

const props = withDefaults(defineProps<MediaPickerOptions & {
  /** Nom du champ, aussi titre de la fenêtre de choix. */
  label: string
  /** Aide, sous le nom. */
  help?: string
  /** Message d'erreur de l'application. */
  error?: string
  /** Montre que le champ est obligatoire ; la validation reste à l'application. */
  required?: boolean
  disabled?: boolean
  /** Nom des champs masqués qui portent les identifiants, pour un formulaire HTML classique. */
  name?: string
}>(), {
  max: undefined,
  accept: undefined,
  query: undefined,
  upload: true,
  controls: () => DEFAULT_BROWSER_CONTROLS,
  folders: true,
  help: undefined,
  error: undefined,
  name: undefined,
})

const emit = defineEmits<{
  /** Valeur modifiée par l'utilisateur : les médias choisis, dans l'ordre. */
  change: [media: Media[]]
  /** Lecture refusée dans la fenêtre de choix : médias, dossiers ou étiquettes. */
  error: [error: SurgeApiError]
}>()

const model = defineModel<SelectionValue>({ default: null })

const THUMBNAIL = 64
const MOVES = [['up', -1, 'arrow-up'], ['down', 1, 'arrow-down']] as const

// Montrer un choix n'est pas le regarder (ED53).
muteSignal()
const { locale, t } = useSurgeMedia()
const id = useId()
const list = ref<HTMLElement | null>(null)
const opener = ref<HTMLButtonElement | null>(null)
const opened = ref(false)
const announcement = ref('')

const chosen = useMediaSelection({ multiple: () => props.multiple, max: () => props.max, ids: selectionIds(model.value) })
/** Médias déjà lus : la fenêtre les rend avec la valeur, inutile de les redemander. */
let known: readonly Media[] = []
const { ids, entries } = chosen
watch(model, value => chosen.set(withKnownMedia(selectionIds(value), known)), { deep: true })

const extra = computed(() => (props.multiple && props.max !== undefined ? Math.max(0, ids.value.length - props.max) : 0))
const description = computed(() => [props.help && 'help', extra.value > 0 && 'max', props.error && 'error'].filter(Boolean).map(part => `${id}-${part}`).join(' ') || undefined)
const openerText = computed(() => t(`field.${ids.value.length > 0 ? 'change' : 'choose'}${props.multiple ? 'Many' : ''}`))

function nameOf(entry: SelectionEntry): string {
  if (entry.media) return mediaName(entry.media)
  return t(entry.status === 'loading' ? 'field.loading' : entry.status === 'missing' ? 'browser.missing' : 'browser.unreadable')
}

function removeLabel(entry: SelectionEntry): string {
  if (entry.media) return t('field.remove', { name: nameOf(entry) })
  return entry.status === 'loading' ? t('browser.remove') : t(entry.status === 'missing' ? 'field.removeMissing' : 'field.removeUnreadable')
}

function onSelect(media: Media[]) {
  known = media
  emit('change', media)
}

function commit() {
  known = entries.value.flatMap(entry => (entry.media ? [entry.media] : []))
  model.value = selectionValue(ids.value, props.multiple)
  emit('change', [...known])
}

/** Bouton d'une ligne, une fois la liste redessinée. */
async function focusRow(index: number, action: string) {
  await nextTick()
  const target = list.value?.children[index]?.querySelector<HTMLElement>(`[data-action="${action}"]`)
  ;(target ?? opener.value)?.focus()
}

function move(entry: SelectionEntry, offset: -1 | 1, action: string) {
  if (!chosen.move(entry.id, offset)) return
  commit()
  const position = ids.value.indexOf(entry.id)
  announcement.value = t('field.moved', { name: nameOf(entry), position: position + 1, total: ids.value.length })
  // Déplacer une ligne dans la page lui fait perdre le focus.
  void focusRow(position, action)
}

function remove(entry: SelectionEntry) {
  const position = ids.value.indexOf(entry.id)
  announcement.value = t('field.removed', { name: nameOf(entry) })
  chosen.remove(entry.id)
  commit()
  void focusRow(Math.min(position, ids.value.length - 1), 'remove')
}

defineExpose({
  /** Mène au champ, après une validation refusée par exemple. */
  focus: () => opener.value?.focus(),
})
</script>

<template>
  <div class="sm-media-field" role="group" :aria-labelledby="`${id}-label`" :aria-describedby="description">
    <p :id="`${id}-label`" class="sm-media-field__label">
      {{ props.label }}
      <span v-if="props.required" class="sm-field__hint">{{ t('field.required') }}</span>
    </p>
    <p v-if="props.help" :id="`${id}-help`" class="sm-field__hint">
      {{ props.help }}
    </p>
    <ul v-if="entries.length > 0" ref="list" class="sm-media-field__list" role="list" :style="PLAIN_LIST_STYLE">
      <li v-for="(entry, index) in entries" :key="entry.id" class="sm-media-field__item">
        <SmThumbnail v-if="entry.media" :media="entry.media" :size="THUMBNAIL" alt="" />
        <span class="sm-media-field__text">
          <span class="sm-browser__name">{{ nameOf(entry) }}</span>
          <span v-if="entry.media" class="sm-browser__details">{{ mediaDetails(entry.media, locale, t).join(' · ') }}</span>
        </span>
        <span class="sm-media-field__actions">
          <template v-if="props.multiple && entries.length > 1">
            <button
              v-for="[action, offset, icon] in MOVES"
              :key="action"
              type="button"
              class="sm-button"
              :data-action="action"
              :disabled="props.disabled"
              :aria-disabled="(offset < 0 ? index === 0 : index === entries.length - 1) ? 'true' : undefined"
              :aria-label="t(`field.${action}`, { name: nameOf(entry) })"
              @click="move(entry, offset, action)"
            >
              <component :is="ICON_COMPONENTS[icon]" />
            </button>
          </template>
          <button v-if="entry.status === 'error'" type="button" class="sm-button" @click="chosen.retry()">
            {{ t('gallery.retry') }}
          </button>
          <button type="button" class="sm-button" data-action="remove" :disabled="props.disabled" :aria-label="removeLabel(entry)" @click="remove(entry)">
            {{ t('browser.remove') }}
          </button>
        </span>
      </li>
    </ul>
    <p v-else class="sm-browser__state">
      {{ t('field.none') }}
    </p>
    <p v-if="extra > 0" :id="`${id}-max`" class="sm-field__error">
      {{ t('field.overMax', { max: props.max!, extra }) }}
    </p>
    <button ref="opener" type="button" class="sm-button" aria-haspopup="dialog" :aria-describedby="description" :disabled="props.disabled" @click="opened = true">
      {{ openerText }}<span :style="VISUALLY_HIDDEN">{{ t('field.forField', { label: props.label }) }}</span>
    </button>
    <p v-if="props.error" :id="`${id}-error`" class="sm-field__error">
      {{ props.error }}
    </p>
    <template v-if="props.name">
      <input v-for="value in ids" :key="value" type="hidden" :name="props.name" :value="value" :disabled="props.disabled">
    </template>
    <span role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>
    <SmMediaPicker
      v-model="model"
      v-model:open="opened"
      :label="props.label"
      :multiple="props.multiple"
      :max="props.max"
      :accept="props.accept"
      :query="props.query"
      :upload="props.upload"
      :controls="props.controls"
      :folders="props.folders"
      :folder-actions="props.folderActions"
      :preview="props.preview"
      @select="onSelect"
      @error="emit('error', $event)"
    />
  </div>
</template>
