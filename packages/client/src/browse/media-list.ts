import type { SurgeClient } from '../client'
import { isSurgeApiError, SurgeApiError } from '../errors'
import type { Media, MediaKind, MediaListQuery } from '../types'
import { createMediaFollower, sameMedia } from './follow'

/**
 * Liste de médias sans framework (galerie, navigateur, sélecteur ; .claude/architecture-browse.md § 6) : filtres
 * imposés par l'application et filtres de l'utilisateur, recherche différée, pages suivantes, médias tenus à jour.
 * L'état est un objet immuable publié à chaque changement (`subscribe`), comme la file d'envoi : Vue, React ou
 * Svelte n'y ajoutent que leur réactivité et leur interface.
 */

/** Critères d'une liste, sans la pagination. */
export type MediaListFilters = Omit<MediaListQuery, 'limit' | 'cursor' | 'withTotal'>

/**
 * `idle` : rien demandé ; `loading` : première page demandée (ou recherche en attente de la fin de la frappe) ;
 * `ready` ; `loading-more` : page suivante demandée ; `error` : dernière demande refusée, `retry()` la refait.
 */
export type MediaListStatus = 'idle' | 'loading' | 'ready' | 'loading-more' | 'error'

export interface MediaListState {
  readonly status: MediaListStatus
  /** Médias chargés ; ceux de la demande précédente restent là pendant `loading`. */
  readonly items: readonly Media[]
  /** Nombre de médias qui répondent aux critères ; null tant qu'il est inconnu. */
  readonly total: number | null
  readonly hasMore: boolean
  readonly error: SurgeApiError | null
  /** Filtres de l'utilisateur, à jour dès la frappe. */
  readonly filters: Readonly<MediaListFilters>
}

export interface MediaListOptions {
  client: { media: Pick<SurgeClient['media'], 'list' | 'getMany'> }
  /** Filtres imposés par l'application : ceux de l'utilisateur ne peuvent que les restreindre (`mergeMediaFilters`). */
  query?: MediaListFilters
  /** Filtres de départ de l'utilisateur. */
  filters?: MediaListFilters
  /** Médias par page (24 par défaut, 100 au plus). */
  pageSize?: number
  /** Demander le nombre total avec la première page (vrai par défaut). */
  total?: boolean
  /** Attente après la dernière frappe avant d'envoyer une recherche, en millisecondes (300 par défaut). */
  searchDelayMs?: number
}

export interface MediaListStore {
  readonly state: MediaListState
  /** Demande la première page (à l'affichage, ou pour tout relire). */
  load: () => Promise<void>
  /** Demande la page suivante ; sans effet pendant une autre demande ou à la fin de la liste. */
  loadMore: () => Promise<void>
  /** Refait la demande qui a échoué. */
  retry: () => Promise<void>
  /**
   * Change des filtres de l'utilisateur (`undefined` en retire un) et relit la liste. Un texte attend la fin de la frappe,
   * seul ou avec le dossier où chercher.
   */
  setFilters: (changes: MediaListFilters) => void
  /** Remplace tous les filtres de l'utilisateur. */
  resetFilters: (filters?: MediaListFilters) => void
  /** Remplace les filtres imposés. */
  setQuery: (query: MediaListFilters) => void
  /** Ajoute un média en tête (après un envoi), sans relire la liste. */
  prepend: (media: Media) => void
  /** Remplace un média déjà affiché. */
  update: (media: Media) => void
  remove: (id: string) => void
  /**
   * Les médias ne sont tenus à jour (adresses signées, préparation des vidéos) que pendant qu'un abonné écoute :
   * rien ne tourne après un rendu serveur.
   */
  subscribe: (listener: (state: MediaListState) => void) => () => void
  /** Interrompt tout et oublie les abonnés. */
  destroy: () => void
}

function asKinds(kind: MediaListQuery['kind']): readonly MediaKind[] {
  return kind === undefined ? [] : typeof kind === 'string' ? [kind] : kind
}

/** Filtres qui accompagnent la frappe d'une recherche : le texte, et où le chercher. */
const SEARCH_FILTERS: readonly (keyof MediaListFilters)[] = ['q', 'folder', 'recursive']

/** Restreint une liste imposée à celle demandée ; sans élément commun, la liste imposée reste entière. */
function narrow<T>(imposed: readonly T[], wanted: readonly T[]): T[] {
  const common = wanted.filter(item => imposed.includes(item))
  return [...(common.length > 0 ? common : imposed)]
}

/**
 * Réunit les filtres imposés et ceux de l'utilisateur, sans jamais élargir les premiers :
 * - genres : ceux des deux listes (ou les genres imposés, s'il n'y en a pas) ;
 * - étiquettes : les médias doivent aussi porter celles de l'utilisateur ; si l'application en impose plusieurs « au
 *   choix » (`any`), l'utilisateur ne peut choisir que parmi elles ;
 * - texte, visibilité, « sans étiquette » : la valeur imposée l'emporte ;
 * - dossier : celui de l'utilisateur, `query.folder` étant le dossier de départ. L'interface ne propose que ses
 *   sous-dossiers ; ce qui limite vraiment l'accès est le dossier du jeton (`folderId` à son émission, côté serveur) ;
 * - tri : celui de l'utilisateur.
 */
export function mergeMediaFilters(query: MediaListFilters = {}, filters: MediaListFilters = {}): MediaListFilters {
  const merged: MediaListFilters = {
    q: query.q || filters.q?.trim() || undefined,
    visibility: query.visibility ?? filters.visibility,
    folder: filters.folder ?? query.folder,
    recursive: filters.recursive ?? query.recursive,
    sort: filters.sort ?? query.sort,
  }
  const kinds = asKinds(query.kind).length > 0 ? narrow(asKinds(query.kind), asKinds(filters.kind)) : [...asKinds(filters.kind)]
  if (kinds.length > 0) merged.kind = kinds

  const imposed = query.tags ?? []
  const wanted = filters.tags ?? []
  if (query.untagged) merged.untagged = true
  else if (imposed.length === 0) {
    if (wanted.length > 0) Object.assign(merged, { tags: [...wanted], tagMatch: filters.tagMatch })
    else if (filters.untagged) merged.untagged = true
  }
  else if (imposed.length > 1 && query.tagMatch !== 'all') Object.assign(merged, { tags: narrow(imposed, wanted), tagMatch: 'any' })
  else Object.assign(merged, { tags: [...new Set([...imposed, ...wanted])], tagMatch: 'all' })

  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined))
}

function toApiError(error: unknown): SurgeApiError {
  if (isSurgeApiError(error)) return error
  return new SurgeApiError({ status: 0, code: 'UNKNOWN', detail: error instanceof Error ? error.message : null, cause: error })
}

export function createMediaList(options: MediaListOptions): MediaListStore {
  const { client } = options
  const limit = Math.min(100, Math.max(1, options.pageSize ?? 24))
  const searchDelay = options.searchDelayMs ?? 300
  let query = options.query ?? {}
  let state: MediaListState = { status: 'idle', items: [], total: null, hasMore: false, error: null, filters: { ...options.filters } }
  let cursor: string | null = null
  let failed: 'first' | 'more' = 'first'
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let destroyed = false
  const listeners = new Set<(state: MediaListState) => void>()

  const follower = createMediaFollower({
    client,
    items: () => state.items,
    onRead(found, missing) {
      const items = state.items.flatMap((media) => {
        if (missing.has(media.id)) return []
        const next = found.get(media.id)
        return next && !sameMedia(media, next) ? [next] : [media]
      })
      if (items.length !== state.items.length || items.some((media, index) => media !== state.items[index])) setItems(items)
    },
  })

  function publish(changes: Partial<MediaListState>) {
    if (destroyed) return
    state = { ...state, ...changes }
    for (const listener of listeners) listener(state)
    if (changes.items && listeners.size > 0) follower.schedule()
  }

  /** Médias ajoutés ou retirés sans relire la liste : le total suit. */
  function setItems(items: readonly Media[]) {
    publish({ items, total: state.total === null ? null : Math.max(0, state.total + items.length - state.items.length) })
  }

  function cancel() {
    if (timer) clearTimeout(timer)
    timer = null
    controller?.abort()
    controller = null
  }

  async function request(page: 'first' | 'more') {
    if (destroyed) return
    cancel()
    const current = new AbortController()
    controller = current
    publish({ status: page === 'first' ? 'loading' : 'loading-more', error: null })
    try {
      const result = await client.media.list({
        ...mergeMediaFilters(query, state.filters),
        limit,
        ...(page === 'first' ? { withTotal: options.total !== false } : { cursor: cursor ?? undefined }),
      }, { signal: current.signal })
      if (current.signal.aborted) return
      cursor = result.nextCursor
      controller = null
      const known = page === 'first' ? [] : state.items
      const ids = new Set(known.map(media => media.id))
      publish({
        status: 'ready',
        // Un média ajouté en tête ou reclassé entre deux pages peut revenir : affiché une seule fois.
        items: [...known, ...result.items.filter(media => !ids.has(media.id))],
        total: page === 'first' ? result.total ?? null : state.total,
        hasMore: cursor !== null,
      })
    }
    catch (error) {
      // Annulée : une demande plus récente (ou `destroy`) a pris la suite.
      if (current.signal.aborted) return
      controller = null
      failed = page
      publish({ status: 'error', error: toApiError(error) })
    }
  }

  function changeFilters(filters: MediaListFilters, wait: boolean) {
    if (destroyed) return
    cancel()
    // Les médias affichés ne répondent plus aux filtres : `loading` dès maintenant, `loadMore` sans effet.
    publish({ filters, status: 'loading', error: null })
    if (!wait) return void request('first')
    timer = setTimeout(() => void request('first'), searchDelay)
  }

  return {
    get state() { return state },
    load: () => request('first'),
    async loadMore() {
      if (state.status === 'ready' && state.hasMore) await request('more')
    },
    async retry() {
      if (state.status === 'error') await request(failed)
    },
    setFilters(changes) {
      const filters = { ...state.filters, ...changes }
      const changed = (Object.keys(changes) as (keyof MediaListFilters)[]).filter(key => JSON.stringify(filters[key]) !== JSON.stringify(state.filters[key]))
      if (changed.length === 0) return
      // Un champ de recherche vidé rend la liste aussitôt ; un autre filtre part sans attendre.
      const typing = changed.includes('q') && changed.every(key => SEARCH_FILTERS.includes(key))
      changeFilters(filters, typing && Boolean(filters.q?.trim()))
    },
    resetFilters: (filters = {}) => changeFilters({ ...filters }, false),
    setQuery(next) {
      if (JSON.stringify(next) === JSON.stringify(query)) return
      query = next
      if (state.status !== 'idle') void request('first')
    },
    prepend: media => setItems([media, ...state.items.filter(item => item.id !== media.id)]),
    update(media) {
      if (state.items.some(item => item.id === media.id && !sameMedia(item, media))) setItems(state.items.map(item => (item.id === media.id ? media : item)))
    },
    remove(id) {
      if (state.items.some(item => item.id === id)) setItems(state.items.filter(item => item.id !== id))
    },
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) follower.schedule()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) follower.stop()
      }
    },
    destroy() {
      destroyed = true
      cancel()
      follower.stop()
      listeners.clear()
    },
  }
}
