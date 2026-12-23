import type { MediaListFilters } from '../browse/media-list'
import type { Credential } from '../credentials'
import { formatBytes, formatClock } from '../format'
import type { Media, MediaKind, Tag, TokenScope } from '../types'
import type { Translate } from './i18n'
import { processingVisible } from './status'
import { kindLabelKey } from './thumbnail'

/**
 * Logique du navigateur de médias sans framework : ce que l'identifiant permet, dossier et recherche traduits en
 * filtres de liste, détails d'un média, déplacement au clavier dans la grille.
 */

/** Réglages montrés au-dessus de la liste. */
export type BrowserControl = 'search' | 'kind' | 'visibility' | 'tags' | 'sort' | 'layout'
export const DEFAULT_BROWSER_CONTROLS: readonly BrowserControl[] = ['search', 'kind', 'sort', 'layout']

export type BrowserLayout = 'grid' | 'list'
export type BrowserSelection = 'none' | 'single' | 'multiple'

/** Ce que l'interface peut proposer ; le serveur reste seul juge. */
export interface BrowserAccess {
  /** Parcourir les dossiers. */
  readonly folders: boolean
  /** Créer, renommer, déplacer, supprimer un dossier. */
  readonly manageFolders: boolean
  /** Envoyer des fichiers. */
  readonly upload: boolean
  /** Voir aussi les médias privés : le filtre de visibilité a un sens. */
  readonly privateMedia: boolean
  /** Dossier auquel le jeton est limité : l'API le montre comme la racine. */
  readonly rootFolder: string | null
}

/** Sans jeton délégué : la liste publique, sans dossiers. */
export const PUBLIC_BROWSER_ACCESS: BrowserAccess = { folders: false, manageFolders: false, upload: false, privateMedia: false, rootFolder: null }

/**
 * Droits lus dans le jeton délégué (demandé au besoin), sans essai qui échoue. Clé publique : rien de plus que la liste
 * publique. Jeton illisible ici : tout est proposé. Lève l'erreur de `getToken`.
 */
export async function browserAccess(credential: Credential): Promise<BrowserAccess> {
  if (credential.kind !== 'delegated') return PUBLIC_BROWSER_ACCESS
  await credential.authorization()
  const claims = credential.claims()
  const scopes = claims?.scopes
  const allows = (scope: TokenScope) => !scopes || scopes.includes(scope)
  const read = allows('media:read')
  return { folders: read, manageFolders: read && allows('media:write'), upload: allows('media:upload'), privateMedia: read, rootFolder: claims?.folder ?? null }
}

/** Dossier de départ imposé par `query.folder` ; null : la racine (du projet, ou celle du jeton). */
export function browserRoot(query: MediaListFilters = {}, access: Pick<BrowserAccess, 'rootFolder'> = PUBLIC_BROWSER_ACCESS): string | null {
  return folderId(query.folder) === access.rootFolder ? null : folderId(query.folder)
}

/** Dossier affiché : celui choisi par l'utilisateur, sinon le dossier de départ. */
export function browserFolder(filters: MediaListFilters = {}, root: string | null = null): string | null {
  return folderId(filters.folder) ?? root
}

function folderId(folder: string | undefined): string | null {
  return folder && folder !== 'root' ? folder : null
}

/**
 * Filtres d'une liste qui suit un dossier : sans recherche, le contenu direct du dossier ; avec une recherche, le dossier
 * et tous ses sous-dossiers. Le dossier passe des filtres imposés à ceux de l'utilisateur, `query.folder` n'étant que
 * le point de départ.
 */
export function browserListFilters(query: MediaListFilters = {}, filters: MediaListFilters = {}, root: string | null = browserRoot(query)): { query: MediaListFilters, filters: MediaListFilters } {
  const { folder: _folder, recursive, ...imposed } = query
  const folder = browserFolder(filters, root) ?? 'root'
  const deep = recursive === true || Boolean(query.q?.trim() || filters.q?.trim())
  return { query: imposed, filters: { ...filters, folder, recursive: deep || undefined } }
}

/** L'utilisateur a restreint la liste (le dossier et le tri n'en retirent rien). */
export function hasActiveFilters(filters: MediaListFilters = {}): boolean {
  return Boolean(filters.q?.trim() || filters.kind?.length || filters.visibility || filters.tags?.length || filters.untagged)
}

/** Étiquettes à proposer, sans celles que la liste impose déjà ; plusieurs imposées « au choix » : celles-là seulement. */
export function browserTags(tags: readonly Tag[], query: MediaListFilters = {}): readonly Tag[] {
  const imposed = query.tags ?? []
  if (query.untagged) return []
  if (imposed.length > 1 && query.tagMatch !== 'all') return tags.filter(tag => imposed.includes(tag.slug))
  return tags.filter(tag => !imposed.includes(tag.slug))
}

/** Genres à proposer : ceux de la liste imposée, sinon tous. */
export function browserKinds(query: MediaListFilters = {}): readonly MediaKind[] {
  const kinds = typeof query.kind === 'string' ? [query.kind] : query.kind ?? []
  return kinds.length > 0 ? kinds : ['image', 'video', 'audio']
}

/** Détails d'un média, du plus au moins utile : genre, dimensions, durée, taille, privé, préparation. */
export function mediaDetails(media: Media, locale: string, t: Translate): string[] {
  return [
    t(kindLabelKey(media.kind)),
    media.width && media.height ? `${media.width} × ${media.height}` : '',
    media.duration ? formatClock(media.duration) : '',
    formatBytes(media.size, locale),
    media.visibility === 'private' ? t('browser.private') : '',
    processingVisible(media.processing) ? t(`processing.states.${media.processing!.status}`) : '',
  ].filter(Boolean)
}

/** Nombre de colonnes d'une grille affichée : les éléments à la hauteur du premier. */
export function gridColumns(items: ArrayLike<Pick<HTMLElement, 'offsetTop'>>): number {
  let columns = 0
  while (columns < items.length && items[columns]!.offsetTop === items[0]!.offsetTop) columns++
  return Math.max(1, columns)
}

/**
 * Place visée par une touche dans une grille : flèches, Début et Fin ; null si la touche ne sert pas à cela ou mène
 * hors de la grille. Vers le bas depuis l'avant-dernière ligne : le dernier élément, si la dernière est plus courte.
 */
export function gridKeyTarget(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, index: number, count: number, columns: number): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null
  const last = count - 1
  const target = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    ArrowUp: index - columns,
    ArrowDown: Math.floor(index / columns) < Math.floor(last / columns) ? Math.min(index + columns, last) : -1,
    Home: 0,
    End: last,
  }[event.key]
  return target === undefined || target < 0 || target > last ? null : target
}

/** Liste sans puces des composants, une ligne par élément. */
export const PLAIN_LIST_STYLE = {
  display: 'grid',
  gap: 'var(--sm-browser-gap, 0.5rem)',
  margin: '0',
  padding: '0',
  listStyle: 'none',
} as const
