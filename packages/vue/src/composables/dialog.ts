import { openModal } from '@surge-media/client'
import { onBeforeUnmount, onMounted, type Ref, watch } from 'vue'

/**
 * Ouvre et ferme une fenêtre `<dialog>` modale d'après `open`, une fois son contenu rendu (le navigateur donne le focus
 * à son premier élément). Une fermeture décidée par le navigateur doit remettre `open` à faux (`@close.self`).
 */
export function useModalDialog(dialog: Ref<HTMLDialogElement | null>, open: Readonly<Ref<boolean>>): void {
  let close: (() => void) | null = null

  function sync(wanted: boolean) {
    if (wanted && !close && dialog.value) close = openModal(dialog.value)
    else if (!wanted) {
      close?.()
      close = null
    }
  }

  watch(open, sync, { flush: 'post' })
  onMounted(() => sync(open.value))
  onBeforeUnmount(() => sync(false))
}
