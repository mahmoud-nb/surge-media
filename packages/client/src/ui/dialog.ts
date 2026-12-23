/**
 * Fenêtre modale des composants (visionneuse, puis sélecteur de médias) : `<dialog>` natif, sans dépendance. Le
 * navigateur fournit le plan du dessus, le reste de la page inactif, Échap et le retour du focus ; il manque
 * seulement l'arrêt du défilement de la page, ajouté ici.
 */

/** Ce qu'il faut d'un `<html>` pour arrêter le défilement (`document.documentElement`). */
export interface ScrollRoot {
  readonly clientWidth: number
  readonly style: Pick<CSSStyleDeclaration, 'overflow' | 'paddingRight'>
}

const locks = new WeakMap<ScrollRoot, { count: number, overflow: string, padding: string }>()

/**
 * Arrête le défilement de la page et rend la fonction qui le rétablit. Plusieurs fenêtres ouvertes : rétabli à la
 * fermeture de la dernière. La largeur rendue par la barre de défilement devient une marge intérieure, sans quoi la page
 * se décalerait ; `scrollbar-gutter` ne convient pas : une fenêtre plein écran laisserait une bande vide à sa place.
 */
export function lockScroll(root: ScrollRoot): () => void {
  const lock = locks.get(root) ?? { count: 0, overflow: root.style.overflow, padding: root.style.paddingRight }
  if (lock.count === 0) {
    const width = root.clientWidth
    root.style.overflow = 'hidden'
    const gained = root.clientWidth - width
    if (gained > 0) root.style.paddingRight = `${gained}px`
  }
  lock.count++
  locks.set(root, lock)
  let released = false
  return () => {
    if (released) return
    released = true
    if (--lock.count > 0) return
    root.style.overflow = lock.overflow
    root.style.paddingRight = lock.padding
    locks.delete(root)
  }
}

/**
 * Ouvre une fenêtre modale et rend la fonction qui la ferme (le navigateur rend alors le focus à l'élément qui
 * l'avait). Fenêtre retirée de la page entre-temps : seul le défilement est rétabli.
 */
export function openModal(dialog: HTMLDialogElement): () => void {
  if (!dialog.open) dialog.showModal()
  const unlock = lockScroll(document.documentElement)
  return () => {
    if (dialog.open) dialog.close()
    unlock()
  }
}
