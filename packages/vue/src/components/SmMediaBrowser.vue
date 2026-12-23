<script setup lang="ts">
/**
 * Navigateur de médias : dossiers, recherche, filtres, grille ou liste, page suivante, et choix d'un ou plusieurs médias
 * (`v-model` : identifiants). N'affiche que ce que l'identifiant permet : avec une clé publique, la liste publique, sans
 * dossiers. **`query` n'est qu'un affichage** : seul un jeton délégué émis avec `folderId` limite vraiment l'accès.
 * Choisir n'est pas regarder : le signal de vue est coupé (ED53). Logique dans le client (`ui/browser`, `browse/*`).
 */
import {
  type BrowserControl,
  browserFolder,
  browserKinds,
  type BrowserLayout,
  browserListFilters,
  browserRoot,
  type BrowserSelection,
  browserTags,
  DEFAULT_BROWSER_CONTROLS,
  errorMessage,
  type Folder,
  galleryListStyle,
  gridColumns,
  gridKeyTarget,
  hasActiveFilters,
  isSurgeApiError,
  kindLabelKey,
  type Media,
  type MediaKind,
  type MediaListFilters,
  mediaName,
  type MediaSort,
  type MediaVisibility,
  PLAIN_LIST_STYLE,
  selectionCountText,
  type SelectionEntry,
  selectionIds,
  type SelectionValue,
  selectionValue,
  type SurgeApiError,
  type Tag,
  VISUALLY_HIDDEN,
} from '@surge-media/client'
import { computed, getCurrentInstance, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { useBrowserAccess } from '../composables/access'
import { muteSignal } from '../composables/analytics'
import { useFolders } from '../composables/folders'
import { useMediaList } from '../composables/list'
import { useLightbox, useNextPage } from '../composables/paging'
import { useMediaSelection } from '../composables/selection'
import { useSurgeMedia } from '../context'
import { ICON_COMPONENTS } from '../icons'
import MediaTile from './MediaTile.vue'
import SmFolderActions from './SmFolderActions.vue'
import SmFolderBreadcrumb from './SmFolderBreadcrumb.vue'
import SmLightbox from './SmLightbox.vue'

const props = withDefaults(defineProps<{
  /** Filtres imposés : l'utilisateur ne peut que les restreindre ; `folder` est le dossier de départ. */
  query?: MediaListFilters
  /** Réglages montrés : `search`, `kind`, `visibility`, `tags`, `sort`, `layout`. */
  controls?: readonly BrowserControl[]
  /** Parcours des dossiers, si le jeton le permet. */
  folders?: boolean
  /** Créer, renommer, déplacer et supprimer des dossiers, si le jeton le permet (`media:write`). */
  folderActions?: boolean
  /** Choix de médias : aucun, un seul ou plusieurs. */
  selection?: BrowserSelection
  /** Nombre de médias au plus, avec `selection="multiple"`. */
  max?: number
  /** Barre du choix (nombre de médias, « Tout désélectionner »…) ; faux si l'application montre la sienne. */
  selectionBar?: boolean
  /** « Voir en grand » : visionneuse. */
  preview?: boolean
  /** Médias par page (100 au plus). */
  pageSize?: number
  /** Largeur minimale d'une colonne de la grille, en pixels CSS. */
  size?: number
  /** Nom de la liste, pour les lecteurs d'écran. */
  label?: string
}>(), {
  query: undefined,
  controls: () => DEFAULT_BROWSER_CONTROLS,
  folders: true,
  selection: 'none',
  max: undefined,
  selectionBar: true,
  pageSize: 24,
  size: 160,
  label: undefined,
})

const emit = defineEmits<{
  /** Média activé (sans choix possible) ou montré en grand : le média et sa place dans la liste. */
  open: [media: Media, index: number]
  /** Choix modifié par l'utilisateur : les médias choisis, dans l'ordre. */
  change: [media: Media[]]
  /** Lecture refusée : médias, dossiers ou étiquettes. */
  error: [error: SurgeApiError]
}>()

/** Identifiant choisi (`single`, null sans choix) ou liste d'identifiants dans l'ordre du choix (`multiple`). */
const model = defineModel<SelectionValue>({ default: null })
/** Filtres de l'utilisateur, dossier compris : à garder dans l'adresse de la page, par exemple. */
const filters = defineModel<MediaListFilters>('filters', { default: () => ({}) })
const layout = defineModel<BrowserLayout>('layout', { default: 'grid' })

const SORTS: readonly MediaSort[] = ['newest', 'oldest', 'name', 'size']
const VISIBILITIES: readonly MediaVisibility[] = ['public', 'private']
const LAYOUTS = [['grid', 'layout-grid'], ['list', 'list']] as const
const LIST_THUMBNAIL = 48
/** Aucun filtre : un critère retiré de `filters` doit l'être aussi de la liste. */
const NO_FILTERS: MediaListFilters = { q: undefined, kind: undefined, visibility: undefined, folder: undefined, recursive: undefined, tags: undefined, tagMatch: undefined, untagged: undefined, sort: undefined }

muteSignal()
const { client, locale, t } = useSurgeMedia()
const instance = getCurrentInstance()
const id = useId()
const root = ref<HTMLElement | null>(null)
const breadcrumb = ref<InstanceType<typeof SmFolderBreadcrumb> | null>(null)
const announcement = ref('')

// ─── Droits de l'identifiant ───
const { access, refused, connect } = useBrowserAccess()

// ─── Dossiers ───
const browsing = computed(() => props.folders && access.value?.folders === true)
const folderList = useFolders({ enabled: browsing })
const start = computed(() => browserRoot(props.query, access.value ?? undefined))
const folder = computed({
  get: () => browserFolder(filters.value, start.value),
  set: next => setFilters({ folder: next === null || next === start.value ? undefined : next }),
})
const searching = computed(() => Boolean(filters.value.q?.trim()))
const subfolders = computed<readonly Folder[]>(() => (browsing.value && !searching.value ? folderList.tree.value.children.get(folder.value) ?? [] : []))
const searchLabel = computed(() => {
  const name = browsing.value && folder.value !== null ? folderList.tree.value.byId.get(folder.value)?.name : undefined
  return name ? t('browser.searchIn', { folder: name }) : t('browser.search')
})

/** Change de dossier ; le bouton utilisé disparaît : le focus va au nom du dossier affiché. */
async function openFolder(next: string | null) {
  folder.value = next
  await nextTick()
  breadcrumb.value?.focus()
}

// ─── Liste et filtres ───
const listed = computed(() => (browsing.value ? browserListFilters(props.query, filters.value, start.value) : { query: props.query ?? {}, filters: filters.value }))
const list = useMediaList({ query: () => listed.value.query, pageSize: props.pageSize, enabled: false })

function setFilters(changes: MediaListFilters) {
  filters.value = Object.fromEntries(Object.entries({ ...filters.value, ...changes }).filter(([, value]) => value !== undefined))
}

watch([access, () => listed.value.filters], ([ready, wanted]) => {
  if (!ready) return
  const next = { ...NO_FILTERS, ...wanted }
  if (list.status.value === 'idle') list.resetFilters(next)
  else list.setFilters(next)
}, { deep: true })

const shows = (control: BrowserControl) => props.controls.includes(control)
const kinds = computed(() => browserKinds(props.query))
const kind = computed(() => (typeof filters.value.kind === 'string' ? filters.value.kind : filters.value.kind?.[0]) ?? '')
const sort = computed(() => filters.value.sort ?? props.query?.sort ?? 'newest')
const filtered = computed(() => hasActiveFilters(filters.value))

// Étiquettes : lues seulement si leur filtre est montré.
const tags = shallowRef<readonly Tag[]>([])
const tagOptions = computed(() => browserTags(tags.value, props.query))
watch([access, () => shows('tags')], async ([ready, shown]) => {
  if (!client || !ready || !shown || tags.value.length > 0) return
  try {
    tags.value = await client.tags.list()
  }
  catch (error) {
    if (isSurgeApiError(error)) emit('error', error)
  }
})

function toggleTag(slug: string) {
  const chosen = filters.value.tags ?? []
  const next = chosen.includes(slug) ? chosen.filter(tag => tag !== slug) : [...chosen, slug]
  setFilters({ tags: next.length > 0 ? next : undefined })
}

/** Retire les filtres (ni le dossier ni le tri) ; le bouton disparaît : le focus va à la recherche. */
async function clearFilters() {
  setFilters({ q: undefined, kind: undefined, visibility: undefined, tags: undefined, tagMatch: undefined, untagged: undefined })
  await nextTick()
  const target = root.value?.querySelector<HTMLElement>('.sm-browser__search, .sm-browser__end')
  target?.focus()
}

function choiceOf(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value
}

// ─── Choix ───
const multiple = computed(() => props.selection === 'multiple')
const chosen = useMediaSelection({ multiple, max: () => props.max, ids: selectionIds(model.value) })
const selected = computed<readonly Media[]>(() => chosen.entries.value.flatMap(entry => (entry.media ? [entry.media] : [])))
const notice = ref('')

watch(model, value => chosen.set(selectionIds(value)), { deep: true })

/** Choix de l'utilisateur : la valeur et les médias sont transmis à l'application. */
function commit() {
  notice.value = ''
  model.value = selectionValue(chosen.ids.value, multiple.value)
  emit('change', [...selected.value])
}

function refuse() {
  notice.value = t('browser.full', { max: props.max ?? 1 })
  announcement.value = notice.value
}

function toggle(media: Media) {
  if (chosen.toggle(media).accepted) commit()
  else refuse()
}

/** Média qui vient d'être envoyé : montré en tête de liste et choisi ; faux si `max` est déjà atteint. */
function add(media: Media): boolean {
  list.prepend(media)
  if (props.selection === 'none') return true
  const { accepted } = chosen.add(media)
  if (accepted) commit()
  else refuse()
  return accepted
}

function remove(id: string) {
  chosen.remove(id)
  commit()
}

async function clearSelection() {
  chosen.clear()
  only.value = false
  commit()
  await nextTick()
  end.value?.focus()
}

// ─── Seulement les médias choisis ───
const only = ref(false)
/** Médias choisis à l'ouverture de cette vue, puis ajoutés : un média retiré reste là, décoché, tant qu'on n'en sort pas. */
const kept = shallowRef<readonly SelectionEntry[]>([])
// Le nombre de médias trouvés ne vaut plus pour cette vue.
watch(only, () => (announcement.value = ''))
watch([only, chosen.entries], ([shown, entries]) => {
  if (!shown) {
    kept.value = []
    return
  }
  const known = new Map(entries.map(entry => [entry.id, entry]))
  const previous = kept.value.map(entry => known.get(entry.id) ?? entry).filter(entry => entry.media || known.has(entry.id))
  const ids = new Set(previous.map(entry => entry.id))
  kept.value = [...previous, ...entries.filter(entry => !ids.has(entry.id))]
})
watch(() => props.selection, () => {
  only.value = false
  notice.value = ''
})

// ─── Médias affichés ───
const items = computed<readonly Media[]>(() => (only.value ? kept.value.flatMap(entry => (entry.media ? [entry.media] : [])) : list.items.value))
/** Médias choisis que l'API ne rend pas : introuvables, ou lecture à refaire. */
const lost = computed(() => (only.value ? kept.value.filter(entry => entry.status === 'missing' || entry.status === 'error') : []))
/** Sans choix, sans visionneuse ni écouteur de `open`, un média ne fait rien : pas de bouton. */
const interactive = computed(() => props.preview || Boolean(instance?.vnode.props?.onOpen))
const loading = computed(() => !only.value && (list.status.value === 'idle' || list.status.value === 'loading'))
const error = computed(() => (!only.value && list.error.value ? errorMessage(list.error.value.code, locale.value) : null))
const showMore = computed(() => !only.value && list.hasMore.value && items.value.length > 0 && !loading.value)
const empty = computed(() => {
  if (items.value.length > 0 || lost.value.length > 0 || loading.value || error.value || pending.value || only.value) return null
  if (filtered.value) return 'noResults'
  return browsing.value && (folder.value !== start.value || subfolders.value.length > 0) ? 'emptyFolder' : 'empty'
})
/** Sans recherche, seul le dossier affiché est filtré : le dire quand il a des sous-dossiers. */
const emptyText = computed(() => (empty.value ? t(`browser.${empty.value === 'noResults' && subfolders.value.length > 0 ? 'noResultsHere' : empty.value}`) : ''))
const resultText = computed(() => (list.total.value === null ? t('gallery.count', { shown: list.items.value.length }) : t('browser.results', { count: list.total.value })))

watch(() => list.error.value ?? folderList.error.value, (next) => {
  if (next) emit('error', next)
})
let settled = false
// Nombre de résultats annoncé une fois la liste relue, sauf à l'affichage de la page.
watch(list.state, (next, previous) => {
  if (next.status === 'loading') announcement.value = ''
  else if (next.status === 'ready' && previous.status === 'loading' && settled) announcement.value = next.items.length > 0 || !empty.value ? resultText.value : emptyText.value
  if (next.status === 'ready') settled = true
})
// ─── Clavier, page suivante, visionneuse ───
const end = ref<HTMLElement | null>(null)
const skipping = ref(false)

function tiles(): HTMLElement[] {
  return [...root.value?.querySelectorAll<HTMLElement>('.sm-browser__choice') ?? []]
}

function onKeydown(event: KeyboardEvent) {
  const all = tiles()
  const index = all.indexOf(event.target as HTMLElement)
  if (index < 0) return
  const lines = root.value!.querySelectorAll<HTMLElement>('.sm-browser__item')
  const target = gridKeyTarget(event, index, all.length, gridColumns(lines))
  if (target === null) return
  event.preventDefault()
  all[target]!.focus()
}

const { pending, busy, showNext } = useNextPage(list, position => tiles()[position], () => {
  announcement.value = countText()
})

function countText(): string {
  return list.total.value === null
    ? t('gallery.count', { shown: list.items.value.length })
    : t('gallery.countOf', { shown: list.items.value.length, total: list.total.value })
}

async function retry() {
  if (refused()) await connect()
  await showNext()
}

const { opened, index: viewed, view } = useLightbox({
  items,
  loadMore: () => {
    if (showMore.value) void list.loadMore()
  },
  focusItem: (position) => {
    const line = root.value?.querySelectorAll<HTMLElement>('.sm-browser__item')[position]
    line?.querySelector<HTMLElement>('.sm-browser__enlarge, button.sm-browser__choice')?.focus()
  },
})

function onOpen(media: Media, position: number) {
  if (props.preview) view(position)
  emit('open', media, position)
}

const selectionText = computed(() => {
  const count = chosen.ids.value.length
  if (!multiple.value) {
    const [entry] = chosen.entries.value
    return t('browser.selectedOne', { name: entry?.media ? mediaName(entry.media) : entry?.status === 'missing' ? t('browser.missing') : '…' })
  }
  return selectionCountText(count, props.max, t)
})
const showSelection = computed(() => props.selectionBar && props.selection !== 'none' && (chosen.ids.value.length > 0 || only.value))

// `add` sert aussi à une application qui a son propre envoi ; le reste, à la barre du sélecteur.
defineExpose({ add, selected, notice, only, clear: clearSelection })
</script>

<template>
  <div ref="root" class="sm-browser" :class="`sm-browser--${layout}`">
    <p v-if="!client" class="sm-browser__state">
      {{ t('gallery.unavailable') }}
    </p>
    <template v-else>
      <div v-if="!only && (browsing || $slots.toolbar)" class="sm-browser__bar">
        <SmFolderBreadcrumb v-if="browsing" ref="breadcrumb" :model-value="folder" :tree="folderList.tree.value" :root="start" @update:model-value="openFolder" />
        <SmFolderActions v-if="browsing && props.folderActions && access?.manageFolders" v-model="folder" :folders="folderList" :root="start" />
        <slot name="toolbar" />
      </div>

      <div v-if="!only && props.controls.length > 0" class="sm-browser__toolbar" role="search" :aria-label="t('browser.search')">
        <div v-if="shows('search')" class="sm-field sm-browser__grow">
          <label :for="`${id}-search`">{{ searchLabel }}</label>
          <input
            :id="`${id}-search`"
            class="sm-field__control sm-browser__search"
            type="search"
            form=""
            autocomplete="off"
            :value="filters.q ?? ''"
            @input="setFilters({ q: choiceOf($event) || undefined })"
          >
        </div>
        <div v-if="shows('kind') && kinds.length > 1" class="sm-field">
          <label :for="`${id}-kind`">{{ t('browser.kind') }}</label>
          <select :id="`${id}-kind`" class="sm-field__control" form="" :value="kind" @change="setFilters({ kind: (choiceOf($event) || undefined) as MediaKind | undefined })">
            <option value="">
              {{ t('browser.allKinds') }}
            </option>
            <option v-for="value in kinds" :key="value" :value="value">
              {{ t(kindLabelKey(value)) }}
            </option>
          </select>
        </div>
        <div v-if="shows('visibility') && access?.privateMedia && !props.query?.visibility" class="sm-field">
          <label :for="`${id}-visibility`">{{ t('browser.visibility') }}</label>
          <select :id="`${id}-visibility`" class="sm-field__control" form="" :value="filters.visibility ?? ''" @change="setFilters({ visibility: (choiceOf($event) || undefined) as MediaVisibility | undefined })">
            <option value="">
              {{ t('browser.allVisibilities') }}
            </option>
            <option v-for="value in VISIBILITIES" :key="value" :value="value">
              {{ t(`browser.${value}`) }}
            </option>
          </select>
        </div>
        <div v-if="shows('sort')" class="sm-field">
          <label :for="`${id}-sort`">{{ t('browser.sort') }}</label>
          <select :id="`${id}-sort`" class="sm-field__control" form="" :value="sort" @change="setFilters({ sort: choiceOf($event) as MediaSort })">
            <option v-for="value in SORTS" :key="value" :value="value">
              {{ t(`browser.sorts.${value}`) }}
            </option>
          </select>
        </div>
        <div v-if="shows('layout')" class="sm-field" role="group" :aria-labelledby="`${id}-layout`">
          <span :id="`${id}-layout`">{{ t('browser.layout') }}</span>
          <span class="sm-browser__layouts">
            <button v-for="[value, icon] in LAYOUTS" :key="value" type="button" class="sm-button" :aria-pressed="layout === value" @click="layout = value">
              <component :is="ICON_COMPONENTS[icon]" />
              {{ t(`browser.layouts.${value}`) }}
            </button>
          </span>
        </div>
        <details v-if="shows('tags') && tagOptions.length > 0" class="sm-browser__tags">
          <summary class="sm-browser__summary">
            {{ filters.tags?.length ? t('browser.tagsChosen', { count: filters.tags.length }) : t('browser.tags') }}
          </summary>
          <div class="sm-browser__tag-list" role="group" :aria-label="t('browser.tags')">
            <label v-for="tag in tagOptions" :key="tag.id" class="sm-tag" :class="`sm-tag--${tag.color}`">
              <input type="checkbox" form="" :checked="filters.tags?.includes(tag.slug) ?? false" @change="toggleTag(tag.slug)">
              {{ tag.name }}
            </label>
          </div>
        </details>
      </div>

      <p v-if="browsing && !only && folderList.error.value" class="sm-browser__state">
        {{ t('folders.error') }}
        <button type="button" class="sm-button" @click="folderList.load()">
          {{ t('gallery.retry') }}
        </button>
      </p>
      <ul v-if="!only && subfolders.length > 0" class="sm-browser__folders" role="list" :aria-label="t('folders.label')" :style="galleryListStyle(props.size)">
        <li v-for="item in subfolders" :key="item.id" style="min-width: 0">
          <button type="button" class="sm-browser__folder" @click="openFolder(item.id)">
            <component :is="ICON_COMPONENTS.folder" :size="20" />
            <span class="sm-browser__name">{{ item.name }}</span>
          </button>
        </li>
      </ul>

      <div class="sm-browser__summary-line">
        <p class="sm-browser__state">
          {{ only ? t('browser.selection') : loading && list.items.value.length === 0 ? t('gallery.loading') : items.length > 0 ? resultText : '' }}
        </p>
        <button v-if="items.length > 0" type="button" class="sm-browser__skip" :style="skipping ? undefined : VISUALLY_HIDDEN" @focus="skipping = true" @blur="skipping = false" @click="end?.focus()">
          {{ t('browser.skip') }}
        </button>
      </div>

      <slot v-if="empty" name="empty" :reason="empty" :clear="clearFilters">
        <div class="sm-browser__empty">
          <p class="sm-browser__state">
            {{ emptyText }}
          </p>
          <button v-if="empty === 'noResults'" type="button" class="sm-button" @click="clearFilters">
            {{ t('browser.clearFilters') }}
          </button>
        </div>
      </slot>

      <ul
        v-if="items.length > 0 || lost.length > 0"
        class="sm-browser__list"
        role="list"
        :aria-label="props.label ?? t(only ? 'browser.selection' : 'browser.label')"
        :aria-busy="loading ? 'true' : undefined"
        :style="layout === 'grid' ? galleryListStyle(props.size) : PLAIN_LIST_STYLE"
        @keydown="onKeydown"
      >
        <MediaTile
          v-for="(item, position) in items"
          :key="item.id"
          :media="item"
          :selection="props.selection"
          :selected="props.selection !== 'none' && chosen.has(item.id)"
          :layout="layout"
          :size="layout === 'grid' ? props.size : LIST_THUMBNAIL"
          :interactive="interactive"
          :preview="props.preview"
          :tags="shows('tags')"
          @toggle="toggle(item)"
          @open="onOpen(item, position)"
        >
          <template v-if="$slots.item" #default="scope">
            <slot name="item" v-bind="scope" />
          </template>
        </MediaTile>
        <li v-for="entry in lost" :key="entry.id" class="sm-browser__lost">
          <span class="sm-browser__state">{{ t(entry.status === 'missing' ? 'browser.missing' : 'browser.unreadable') }}</span>
          <button v-if="entry.status === 'error'" type="button" class="sm-button" @click="chosen.retry()">
            {{ t('gallery.retry') }}
          </button>
          <button type="button" class="sm-button" @click="remove(entry.id)">
            {{ t('browser.remove') }}
          </button>
        </li>
      </ul>

      <div ref="end" class="sm-browser__end" tabindex="-1">
        <div v-if="error || showMore || pending" class="sm-gallery__footer">
          <p v-if="error" class="sm-gallery__error" role="alert">
            {{ error }}
          </p>
          <p v-if="showMore" class="sm-browser__state">
            {{ countText() }}
          </p>
          <button type="button" class="sm-button" :aria-disabled="busy ? 'true' : undefined" @click="retry">
            {{ busy ? t('gallery.loading') : error ? t('gallery.retry') : t('gallery.more') }}
          </button>
        </div>
      </div>
      <div v-if="showSelection" class="sm-browser__selection">
        <p class="sm-browser__count">
          {{ selectionText }}
        </p>
        <p v-if="notice" class="sm-browser__notice">
          {{ notice }}
        </p>
        <button v-if="multiple" type="button" class="sm-button" :aria-pressed="only" @click="only = !only">
          {{ t('browser.onlySelected') }}
        </button>
        <button type="button" class="sm-button" @click="clearSelection">
          {{ multiple ? t('browser.clearSelection') : t('browser.remove') }}
        </button>
      </div>
      <span role="status" :style="VISUALLY_HIDDEN">{{ announcement }}</span>

      <SmLightbox v-if="props.preview" v-model:open="opened" v-model:index="viewed" :media="items" :total="only ? undefined : list.total.value ?? undefined" />
    </template>
  </div>
</template>
