import type { Folder } from '../types'

/**
 * Arbre des dossiers d'un projet, construit depuis la liste à plat de l'API (`client.folders.list()`) : chemin,
 * descendants, ordre d'affichage, déplacements permis (fonctions pures ; mêmes règles que le serveur, qui reste
 * seul juge). Avec un jeton limité à un dossier, la racine de l'arbre est ce dossier.
 */

/** Niveaux d'imbrication au plus (un dossier à la racine est au niveau 1). */
export const FOLDER_MAX_DEPTH = 8

export interface FolderTree {
  readonly byId: ReadonlyMap<string, Folder>
  /** Sous-dossiers par parent (`null` : la racine), triés par nom. */
  readonly children: ReadonlyMap<string | null, readonly Folder[]>
}

export function buildFolderTree(folders: readonly Folder[]): FolderTree {
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const children = new Map<string | null, Folder[]>()
  for (const folder of folders) {
    // Parent absent de la liste : rattaché à la racine plutôt que perdu.
    const parent = folder.parentId !== null && byId.has(folder.parentId) ? folder.parentId : null
    const siblings = children.get(parent)
    if (siblings) siblings.push(folder)
    else children.set(parent, [folder])
  }
  for (const siblings of children.values()) siblings.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return { byId, children }
}

/** Dossiers de la racine jusqu'à celui-ci (inclus) : fil d'Ariane ; vide s'il est inconnu ou nul (la racine). */
export function folderPath(tree: FolderTree, id: string | null): Folder[] {
  const path: Folder[] = []
  const seen = new Set<string>()
  let current = id === null ? undefined : tree.byId.get(id)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current)
    current = current.parentId === null ? undefined : tree.byId.get(current.parentId)
  }
  return path
}

/** Chemin lisible (« Produits / 2026 ») ; vide pour la racine. */
export function folderPathLabel(tree: FolderTree, id: string | null, separator = ' / '): string {
  return folderPath(tree, id).map(folder => folder.name).join(separator)
}

/** Le dossier et tous ses descendants. */
export function folderDescendants(tree: FolderTree, id: string): Set<string> {
  const found = new Set<string>([id])
  // Un ensemble se parcourt avec les éléments ajoutés en route ; un cycle n'y entre pas deux fois.
  for (const current of found) {
    for (const child of tree.children.get(current) ?? []) found.add(child.id)
  }
  return found
}

export interface FolderRow {
  readonly folder: Folder
  /** Niveau : 1 à la racine. */
  readonly depth: number
}

/** Arbre à plat, dans l'ordre d'affichage (chaque dossier suivi de ses sous-dossiers), avec les niveaux. */
export function flattenFolders(tree: FolderTree): FolderRow[] {
  const rows: FolderRow[] = []
  const seen = new Set<string>()
  const visit = (parent: string | null, depth: number) => {
    for (const folder of tree.children.get(parent) ?? []) {
      if (seen.has(folder.id)) continue
      seen.add(folder.id)
      rows.push({ folder, depth })
      visit(folder.id, depth + 1)
    }
  }
  visit(null, 1)
  return rows
}

function height(rows: readonly FolderRow[], ids: ReadonlySet<string>, depth: number): number {
  return Math.max(...rows.filter(row => ids.has(row.folder.id)).map(row => row.depth)) - depth + 1
}

/**
 * Parents proposés pour déplacer un dossier, dans l'ordre d'affichage (`null` : la racine) : sans le dossier
 * lui-même, ses descendants, son parent actuel, ni ceux où l'arbre dépasserait `FOLDER_MAX_DEPTH` niveaux. Un jeton
 * limité à un dossier ne connaît pas les niveaux au-dessus : le serveur peut encore répondre `FOLDER_DEPTH_EXCEEDED`.
 */
export function folderMoveTargets(tree: FolderTree, id: string): (Folder | null)[] {
  const rows = flattenFolders(tree)
  const moved = rows.find(row => row.folder.id === id)
  if (!moved) return []
  const inside = folderDescendants(tree, id)
  const levels = height(rows, inside, moved.depth)
  const parent = folderPath(tree, id).at(-2)?.id ?? null
  const targets = rows
    .filter(({ folder, depth }) => !inside.has(folder.id) && folder.id !== parent && depth + levels <= FOLDER_MAX_DEPTH)
    .map(row => row.folder)
  return parent === null ? targets : [null, ...targets]
}
