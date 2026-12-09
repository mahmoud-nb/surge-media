import { createSurgeMedia, SmImage, SmPicture } from '@surge-media/vue'
import { type Component, createApp, h, ref, shallowRef } from 'vue'
import { config, configured } from '../../config'
import { fetchToken } from '../../data/clients'
import type { RenderRequest } from '../bridge'

/**
 * Adaptateur Vue de l'aperçu (ED39, PG7) : `mount(el, request)` → `{ update, unmount }`. Le composant reçoit le
 * média lu par le playground et les props modifiées ; le plugin a son propre client, avec l'identifiant de la fiche
 * (PG3), pour ce que le composant fait seul (réglages du projet, URL signées, traitement). Les adaptateurs React et
 * Svelte auront la même forme.
 */
const COMPONENTS: Readonly<Record<string, Component>> = { SmImage, SmPicture }

export interface AdapterHooks {
  onEvent: (name: string, payload: unknown) => void
}

export interface MountedPreview {
  update: (request: RenderRequest) => void
  unmount: () => void
}

function listenerName(event: string): string {
  return `on${event.charAt(0).toUpperCase()}${event.slice(1)}`
}

export function mount(element: HTMLElement, request: RenderRequest, hooks: AdapterHooks): MountedPreview {
  const current = shallowRef(request)
  const locale = ref<string>(request.locale)
  const app = createApp({
    name: 'PlaygroundPreview',
    render() {
      const { component, props, media, events } = current.value
      const target = COMPONENTS[component]
      if (!target || !media) return null
      const listeners = Object.fromEntries(events.map(name => [listenerName(name), (payload: unknown) => hooks.onEvent(name, payload)]))
      // Une clé par média : changer de média repart du premier état (dérivé, puis repli).
      return h(target, { key: `${component}:${media.id}`, ...props, media, ...listeners })
    },
  })
  const usePublishable = request.credential === 'publishable' && Boolean(config.publishableKey)
  app.use(createSurgeMedia(configured
    ? {
        baseUrl: config.baseUrl,
        projectId: config.projectId,
        ...(usePublishable ? { publishableKey: config.publishableKey } : { getToken: () => fetchToken('read') }),
        locale,
      }
    : { locale }))
  app.mount(element)
  return {
    update(next) {
      current.value = next
      locale.value = next.locale
    },
    unmount() {
      app.unmount()
    },
  }
}
