import { type BrowserAccess, browserAccess, PUBLIC_BROWSER_ACCESS } from '@surge-media/client'
import { type MaybeRefOrGetter, onMounted, shallowRef, type ShallowRef, toValue, watch } from 'vue'
import { useSurgeMedia } from '../context'

export interface UseBrowserAccessResult {
  /** Null tant que l'identifiant n'est pas lu. */
  access: ShallowRef<BrowserAccess | null>
  /** L'application a refusé de donner un jeton : la lecture des médias échoue de la même façon, et le dit. */
  refused: () => boolean
  connect: () => Promise<void>
}

/** Ce que permet l'identifiant du plugin (`browserAccess` du client), lu dans le navigateur quand `enabled` devient vrai. */
export function useBrowserAccess(enabled: MaybeRefOrGetter<boolean> = true): UseBrowserAccessResult {
  const { client } = useSurgeMedia()
  const access = shallowRef<BrowserAccess | null>(null)
  let refused = false

  async function connect() {
    if (!client) return
    refused = false
    try {
      access.value = await browserAccess(client.credential)
    }
    catch {
      refused = true
      access.value = PUBLIC_BROWSER_ACCESS
    }
  }

  onMounted(() => {
    watch(() => toValue(enabled), (on) => {
      if (on) void connect()
    }, { immediate: true })
  })
  return { access, refused: () => refused, connect }
}
