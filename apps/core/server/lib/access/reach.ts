import { descendantIds, indexFolders } from '#shared/utils/folders'
import type { Prisma } from '../../generated/prisma/client'
import { folderError } from '../../utils/folders'
import { listFolders } from '../folders/service'
import type { DelegatedGrant } from './delegated'

/**
 * Part d'un projet qu'atteint un identifiant (.claude/architecture-browse.md, ED41 et ED42) : un jeton délégué émis
 * avec `folderId` ne voit que ce dossier et ses sous-dossiers, dans toute l'API v1 et à la diffusion des médias
 * privés. Ce dossier tient lieu de racine : le jeton ne connaît ni ses parents, ni ses voisins.
 *
 * Point de passage unique : `requireApiProject` calcule la part, les lectures (`queries.ts`) l'exigent, les écritures
 * traduisent leurs dossiers par `reachableFolderId`. Le test tests/api-reach.test.ts classe chaque route v1.
 */
export interface FolderReach {
  /** Dossier du jeton : la racine de ce qu'il voit. */
  rootId: string
  /** Ce dossier et tous ses descendants ; vide s'il a été supprimé (plus aucun accès). */
  ids: ReadonlySet<string>
}

/** Part atteinte par l'identifiant ; `null` : tout le projet. Arbre des dossiers lu dans son cache par révision. */
export async function principalReach(principal: { delegated: Pick<DelegatedGrant, 'projectId' | 'folderId'> | null }): Promise<FolderReach | null> {
  const { delegated } = principal
  if (!delegated?.folderId) return null
  const index = indexFolders(await listFolders({ type: 'project', id: delegated.projectId }))
  const known = index.byId.has(delegated.folderId)
  return { rootId: delegated.folderId, ids: new Set(known ? descendantIds(index, delegated.folderId) : []) }
}

/** Condition de base de données d'une part ; `null` : aucune restriction. */
export function reachWhere(reach: FolderReach | null): Prisma.MediaWhereInput | null {
  return reach && { folderId: { in: [...reach.ids] } }
}

/** Un média de ce dossier (`null` = hors dossier) est-il atteint ? */
export function isReachable(reach: FolderReach | null, folderId: string | null): boolean {
  return !reach || (folderId !== null && reach.ids.has(folderId))
}

/**
 * Dossier demandé par l'appelant → dossier réel : `null` (racine) désigne le dossier du jeton. 404 FOLDER_NOT_FOUND
 * hors de la part atteinte, comme pour un dossier qui n'existe pas.
 */
export function reachableFolderId(reach: FolderReach | null, folderId: string | null): string | null {
  if (!reach) return folderId
  const id = folderId ?? reach.rootId
  if (!reach.ids.has(id)) throw folderError(404, 'FOLDER_NOT_FOUND')
  return id
}

/** Dossier que l'appelant peut renommer, déplacer ou supprimer : jamais le dossier du jeton lui-même (404). */
export function requireWritableFolder(reach: FolderReach | null, folderId: string): string {
  if (reach && (folderId === reach.rootId || !reach.ids.has(folderId))) throw folderError(404, 'FOLDER_NOT_FOUND')
  return folderId
}

/** Dossier réel → dossier montré à l'appelant : celui du jeton est sa racine (`null`). */
export function shownFolderId(rootId: string | null | undefined, folderId: string | null): string | null {
  return rootId && folderId === rootId ? null : folderId
}
