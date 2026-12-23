import type { BrowserControl, MediaKind, MediaListFilters } from '@surge-media/client'

/** Réglages communs du sélecteur et du champ de formulaire (interne : `defineProps` les réunit aux leurs). */
export interface MediaPickerOptions {
  /** Plusieurs médias : la valeur est une liste d'identifiants, dans l'ordre du choix. */
  multiple?: boolean
  /** Nombre de médias au plus, avec `multiple`. */
  max?: number
  /** Genres acceptés, à choisir comme à envoyer ; tous par défaut. */
  accept?: readonly MediaKind[]
  /** Filtres imposés à la liste ; `folder` est le dossier de départ, où vont aussi les envois. */
  query?: MediaListFilters
  /** Onglet « Envoyer », si le jeton le permet (`media:upload`). */
  upload?: boolean
  /** Réglages montrés au-dessus de la liste. */
  controls?: readonly BrowserControl[]
  /** Parcours des dossiers, si le jeton le permet. */
  folders?: boolean
  /** Créer, renommer, déplacer et supprimer des dossiers, si le jeton le permet (`media:write`). */
  folderActions?: boolean
  /** « Voir en grand » à côté de chaque média. */
  preview?: boolean
}
