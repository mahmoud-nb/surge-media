import type { MediaListFilters } from '../browse/media-list'
import type { Media, MediaKind } from '../types'
import type { UploadItem } from '../upload/queue'
import { browserKinds } from './browser'
import type { Translate } from './i18n'
import { canCancelUpload } from './uploader'

/**
 * Logique du sélecteur de médias et du champ de formulaire sans framework : valeur de l'application, genres acceptés,
 * envois en cours, textes du choix.
 */

/** Valeur d'un choix : un identifiant (null sans choix), ou la liste des identifiants dans l'ordre du choix. */
export type SelectionValue = string | readonly string[] | null

/** Identifiants d'une valeur, simple ou multiple. */
export function selectionIds(value: SelectionValue | undefined): readonly string[] {
  return typeof value === 'string' ? (value ? [value] : []) : value ?? []
}

/** Valeur à rendre à l'application : une liste, ou un seul identifiant. */
export function selectionValue(ids: readonly string[], multiple: boolean): SelectionValue {
  return multiple ? [...ids] : ids[0] ?? null
}

/** « Médias choisis : 3 sur 8. » */
export function selectionCountText(count: number, max: number | undefined, t: Translate): string {
  return max === undefined ? t('browser.selected', { count }) : t('browser.selectedMax', { count, max })
}

/**
 * Filtres imposés d'un sélecteur : ceux de l'application, réduits aux genres acceptés. Sans genre commun, `accept`
 * l'emporte : c'est lui qui dit ce que le champ peut recevoir.
 */
export function pickerQuery(query: MediaListFilters = {}, accept?: readonly MediaKind[]): MediaListFilters {
  if (!accept?.length) return query
  const kinds = query.kind === undefined ? accept : browserKinds(query).filter(kind => accept.includes(kind))
  return { ...query, kind: [...(kinds.length > 0 ? kinds : accept)] }
}

/** Fermer maintenant interromprait un envoi. */
export function hasRunningUploads(items: readonly Pick<UploadItem, 'status'>[]): boolean {
  return items.some(item => canCancelUpload(item) || item.status === 'poster')
}

/** Médias connus d'une liste d'identifiants, sinon l'identifiant à lire. */
export function withKnownMedia(ids: readonly string[], known: readonly Media[]): (Media | string)[] {
  const byId = new Map(known.map(media => [media.id, media]))
  return ids.map(id => byId.get(id) ?? id)
}
