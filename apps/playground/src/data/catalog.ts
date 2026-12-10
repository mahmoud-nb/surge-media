import type { Media, MediaKind, MediaVisibility, Project } from '@surge-media/client'
import { computed, reactive, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { config } from '../config'
import { locale } from '../i18n'
import { clientFor, type CredentialChoice } from './clients'
import { isUnreachable, nextRetryDelay } from './retry'

/**
 * Catalogue des médias du projet (architecture-playground.md, § 5) : une liste par genre, visibilité et
 * identifiant, lue une fois et partagée par les pages et le sélecteur de média. Si le serveur ne répond pas (la
 * démo redémarre), nouveaux essais automatiques à 5, 10 puis 20 s, avec un décompte, puis bouton « Réessayer ».
 */
export interface CatalogEntry {
  status: 'loading' | 'ready' | 'error'
  items: Media[]
  /** Erreur brute (le message est traduit à l'affichage, dans la langue du moment). */
  error: unknown
  unreachable: boolean
  /** Secondes avant le prochain essai automatique, ou null. */
  retryIn: number | null
}

interface Slot {
  state: CatalogEntry
  failures: number
  timer: ReturnType<typeof setInterval> | null
  load: () => Promise<void>
}

const slots = new Map<string, Slot>()

function createSlot(kind: MediaKind | null, visibility: MediaVisibility | undefined, credential: CredentialChoice): Slot {
  const state = reactive<CatalogEntry>({ status: 'loading', items: [], error: null, unreachable: false, retryIn: null })
  const slot: Slot = {
    state,
    failures: 0,
    timer: null,
    async load() {
      if (slot.timer) clearInterval(slot.timer)
      slot.timer = null
      state.status = 'loading'
      state.retryIn = null
      const client = clientFor(credential)
      if (!client) {
        state.status = 'ready'
        state.items = []
        return
      }
      try {
        // Plus anciens d'abord : le contenu de référence avant les ajouts ; en démo, seulement les médias hors dossier
        // (les envois du playground vont dans un dossier imposé et la démo ne les sert pas : DM8, PG14).
        const { items } = await client.media.list({ kind: kind ?? undefined, visibility, folder: config.catalogFolder || undefined, sort: 'oldest', limit: 50 })
        state.items = items
        state.status = 'ready'
        state.error = null
        state.unreachable = false
        slot.failures = 0
      }
      catch (error) {
        state.status = 'error'
        state.error = error
        state.unreachable = isUnreachable(error)
        slot.failures++
        const delay = state.unreachable ? nextRetryDelay(slot.failures) : null
        if (delay !== null) scheduleRetry(slot, delay)
      }
    },
  }
  return slot
}

function scheduleRetry(slot: Slot, delay: number) {
  slot.state.retryIn = delay
  slot.timer = setInterval(() => {
    const left = (slot.state.retryIn ?? 1) - 1
    if (left > 0) {
      slot.state.retryIn = left
      return
    }
    void slot.load()
  }, 1000)
}

export interface UseMediaCatalogOptions {
  visibility?: MediaVisibility
  credential?: CredentialChoice
}

/** Médias d'un genre, ou de tous (`null`) ; `kind` peut changer : la liste suit. */
export function useMediaCatalog(kind: MaybeRefOrGetter<MediaKind | null>, options: UseMediaCatalogOptions = {}) {
  const credential = options.credential ?? 'auto'
  const key = computed(() => `${credential}:${toValue(kind) ?? 'all'}:${options.visibility ?? 'any'}`)
  const slot = shallowRef<Slot>()

  watch(key, (value) => {
    let existing = slots.get(value)
    if (!existing) {
      existing = createSlot(toValue(kind), options.visibility, credential)
      slots.set(value, existing)
      void existing.load()
    }
    slot.value = existing
  }, { immediate: true })

  const state = computed(() => slot.value!.state)
  const message = computed(() => {
    const error = state.value.error
    if (!error) return null
    return clientFor(credential)?.errorMessage(error, locale.value) ?? String(error)
  })
  return {
    state,
    message,
    reload: () => {
      slot.value!.failures = 0
      return slot.value!.load()
    },
  }
}

/** Réglages du projet (politique, formats, dimension maximale) : null tant qu'ils ne sont pas lus. */
export function useProject(credential: CredentialChoice = 'auto') {
  const project = shallowRef<Project | null>(null)
  const client = clientFor(credential)
  if (client) client.project().then(value => (project.value = value), () => {})
  return project
}
