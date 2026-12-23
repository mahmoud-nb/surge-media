import type { SurgeClient } from '../client'
import { isSurgeApiError, SurgeApiError } from '../errors'
import type { Media } from '../types'
import { createMediaFollower, sameMedia } from './follow'

/**
 * Médias choisis (navigateur, sélecteur, champ de formulaire ; .claude/architecture-browse.md § 6), sans framework :
 * la valeur est la liste ordonnée des identifiants, les médias en sont relus pour l'affichage. Un identifiant n'est
 * jamais retiré de lui-même, ni parce que son média est introuvable, ni après une erreur réseau : la valeur
 * enregistrée par l'application ne change que sur une action de l'utilisateur ou de l'application (ED48).
 */

/** `loading` : média demandé ; `ready` ; `missing` : l'API ne le connaît pas (supprimé, hors de portée) ; `error` : lecture à refaire. */
export type SelectionStatus = 'loading' | 'ready' | 'missing' | 'error'

export interface SelectionEntry {
  readonly id: string
  readonly status: SelectionStatus
  readonly media: Media | null
  readonly error: SurgeApiError | null
}

export interface MediaSelectionState {
  /** Identifiants choisis, dans l'ordre du choix. */
  readonly ids: readonly string[]
  readonly entries: readonly SelectionEntry[]
  /** `max` est atteint : un choix de plus serait refusé. */
  readonly full: boolean
}

export interface MediaSelectionOptions {
  client: { media: Pick<SurgeClient['media'], 'getMany'> }
  /** Plusieurs médias (faux par défaut : un nouveau choix remplace le précédent). */
  multiple?: boolean
  /** Nombre de médias au plus, avec `multiple`. */
  max?: number
  /** Valeur de départ. */
  ids?: readonly string[]
}

/** Un choix refusé porte son motif, à montrer à l'utilisateur. */
export type SelectionResult = { readonly accepted: true } | { readonly accepted: false, readonly reason: 'max' }

export interface MediaSelection {
  readonly state: MediaSelectionState
  has: (id: string) => boolean
  /** Choisit ou retire un média ; donner l'objet `Media` évite de le relire. */
  toggle: (media: Media | string) => SelectionResult
  add: (media: Media | string) => SelectionResult
  remove: (id: string) => void
  /** Avance (−1) ou recule (+1) un média dans l'ordre ; faux s'il est déjà au bout. */
  move: (id: string, offset: -1 | 1) => boolean
  /**
   * Valeur donnée par l'application, gardée entière même au-delà de `max` ; sans `multiple`, le premier identifiant.
   * Donner des objets `Media` évite de les relire.
   */
  set: (media: readonly (Media | string)[]) => void
  clear: () => void
  /** Relit les médias en erreur. */
  retry: () => void
  /** Les médias ne sont lus et tenus à jour que pendant qu'un abonné écoute. */
  subscribe: (listener: (state: MediaSelectionState) => void) => () => void
  destroy: () => void
}

export function createMediaSelection(options: MediaSelectionOptions): MediaSelection {
  const multiple = options.multiple === true
  const max = multiple ? options.max ?? Number.POSITIVE_INFINITY : 1
  let destroyed = false
  let state: MediaSelectionState = { ids: [], entries: [], full: false }
  let reading = false
  const controller = new AbortController()
  const listeners = new Set<(state: MediaSelectionState) => void>()

  const follower = createMediaFollower({
    client: options.client,
    items: () => state.entries.flatMap(entry => (entry.media ? [entry.media] : [])),
    onRead: (found, missing) => settle(found, missing),
  })

  function publish(entries: readonly SelectionEntry[]) {
    if (destroyed) return
    state = { ids: entries.map(entry => entry.id), entries, full: multiple && entries.length >= max }
    for (const listener of listeners) listener(state)
    if (listeners.size === 0) return
    follower.schedule()
    void read()
  }

  /** Médias relus, sans toucher aux identifiants ni à leur ordre. */
  function settle(found: ReadonlyMap<string, Media>, missing: ReadonlySet<string>) {
    const entries = state.entries.map((entry): SelectionEntry => {
      const media = found.get(entry.id)
      if (media) return entry.media && entry.status === 'ready' && sameMedia(entry.media, media) ? entry : { id: entry.id, status: 'ready', media, error: null }
      return missing.has(entry.id) ? { id: entry.id, status: 'missing', media: null, error: null } : entry
    })
    if (entries.some((entry, index) => entry !== state.entries[index])) publish(entries)
  }

  /** Lit en une demande les médias inconnus ; ceux ajoutés pendant la lecture partent dans la suivante. */
  async function read() {
    if (reading || destroyed) return
    const wanted = state.entries.filter(entry => entry.status === 'loading').map(entry => entry.id)
    if (wanted.length === 0) return
    reading = true
    try {
      const found = new Map((await options.client.media.getMany(wanted, { signal: controller.signal })).map(media => [media.id, media]))
      reading = false
      settle(found, new Set(wanted.filter(id => !found.has(id))))
      // Médias choisis pendant cette lecture.
      void read()
    }
    catch (cause) {
      reading = false
      if (destroyed) return
      const error = isSurgeApiError(cause) ? cause : new SurgeApiError({ status: 0, code: 'UNKNOWN', detail: cause instanceof Error ? cause.message : null, cause })
      publish(state.entries.map(entry => (entry.status === 'loading' && wanted.includes(entry.id) ? { ...entry, status: 'error', error } : entry)))
    }
  }

  const has = (id: string) => state.ids.includes(id)

  function entryOf(media: Media | string): SelectionEntry {
    if (typeof media !== 'string') return { id: media.id, status: 'ready', media, error: null }
    return state.entries.find(entry => entry.id === media) ?? { id: media, status: 'loading', media: null, error: null }
  }

  function add(media: Media | string): SelectionResult {
    const entry = entryOf(media)
    if (has(entry.id)) return { accepted: true }
    if (multiple && state.ids.length >= max) return { accepted: false, reason: 'max' }
    publish(multiple ? [...state.entries, entry] : [entry])
    return { accepted: true }
  }

  function remove(id: string) {
    if (has(id)) publish(state.entries.filter(entry => entry.id !== id))
  }

  function set(media: readonly (Media | string)[]) {
    const ids = media.map(item => (typeof item === 'string' ? item : item.id))
    const wanted = media.filter((_item, index) => ids.indexOf(ids[index]!) === index).slice(0, multiple ? undefined : 1).map(entryOf)
    if (wanted.length === state.ids.length && wanted.every((entry, index) => entry.id === state.ids[index])) return
    publish(wanted)
  }

  if (options.ids) set(options.ids)

  return {
    get state() { return state },
    has,
    toggle(media) {
      const id = typeof media === 'string' ? media : media.id
      if (!has(id)) return add(media)
      remove(id)
      return { accepted: true }
    },
    add,
    remove,
    move(id, offset) {
      const from = state.ids.indexOf(id)
      const to = from + offset
      if (from < 0 || to < 0 || to >= state.ids.length) return false
      const entries = [...state.entries]
      entries.splice(to, 0, ...entries.splice(from, 1))
      publish(entries)
      return true
    },
    set,
    clear: () => set([]),
    retry() {
      if (state.entries.some(entry => entry.status === 'error')) {
        publish(state.entries.map(entry => (entry.status === 'error' ? { ...entry, status: 'loading', error: null } : entry)))
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        follower.schedule()
        void read()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) follower.stop()
      }
    },
    destroy() {
      destroyed = true
      controller.abort()
      follower.stop()
      listeners.clear()
    },
  }
}
