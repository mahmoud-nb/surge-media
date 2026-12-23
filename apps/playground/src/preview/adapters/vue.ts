import {
  createSurgeMedia,
  SmAudio,
  SmGallery,
  SmImage,
  SmLightbox,
  SmMedia,
  SmMediaBrowser,
  SmMediaField,
  SmMediaPicker,
  SmPicture,
  SmProcessingStatus,
  SmThumbnail,
  SmUploader,
  SmVideo,
} from '@surge-media/vue'
import { type Component, createApp, h, ref, shallowRef } from 'vue'
import { config, configured } from '../../config'
import { browsePurpose, fetchToken } from '../../data/clients'
import type { RenderRequest, SignalStatus } from '../bridge'

/**
 * Adaptateur Vue de l'aperçu (ED39, PG7) : `mount(el, request)` → `{ update, unmount }`. Le composant reçoit le
 * média lu par le playground (ou son état de traitement) et les props modifiées ; le plugin a son propre client, avec
 * l'identifiant de la fiche (PG3) : clé publique, jetons délégués de lecture ou d'envoi. Les adaptateurs React et
 * Svelte auront la même forme.
 */
const COMPONENTS: Readonly<Record<string, Component>> = {
  SmAudio,
  SmGallery,
  SmImage,
  SmLightbox,
  SmMedia,
  SmMediaBrowser: SmMediaBrowser as Component,
  SmMediaField: SmMediaField as Component,
  SmMediaPicker: SmMediaPicker as Component,
  SmPicture,
  SmProcessingStatus,
  SmThumbnail,
  SmUploader,
  SmVideo,
}

export interface AdapterHooks {
  onEvent: (name: string, payload: unknown) => void
  /** Prop changée depuis l'aperçu (bouton `trigger`). */
  onSet: (name: string, value: unknown) => void
  /** État du signal des composants une fois le projet lu (option `analytics` activée). */
  onSignalStatus: (status: SignalStatus) => void
}

export interface MountedPreview {
  update: (request: RenderRequest) => void
  /** Envoie la file du signal tout de suite. */
  flush: () => void
  unmount: () => void
}

function listenerName(event: string): string {
  return `on${event.charAt(0).toUpperCase()}${event.slice(1)}`
}

function credentialOptions(request: RenderRequest) {
  if (request.credential === 'publishable' && config.publishableKey) return { publishableKey: config.publishableKey }
  const purpose = request.credential === 'upload' ? 'upload' : request.credential === 'manage' || request.credential === 'pick' ? browsePurpose : 'read'
  return { getToken: () => fetchToken(purpose) }
}

export function mount(element: HTMLElement, request: RenderRequest, hooks: AdapterHooks): MountedPreview {
  const current = shallowRef(request)
  const locale = ref<string>(request.locale)
  const app = createApp({
    name: 'PlaygroundPreview',
    render() {
      const { component, props, media, items, mediaProp, scenario, events, trigger } = current.value
      const target = COMPONENTS[component]
      if (!target || (mediaProp && mediaProp !== 'list' && !media)) return null
      const listeners = Object.fromEntries(events.map(name => [listenerName(name), (...payload: unknown[]) => hooks.onEvent(name, payload.length > 1 ? payload : payload[0])]))
      const input = mediaProp === 'list' ? { media: items } : mediaProp === 'media' ? { media } : mediaProp === 'processing' ? { processing: media?.processing ?? null } : {}
      // Une clé par média et scénario : changer de média repart du premier état (dérivé, puis repli). Taille de page :
      // lue une seule fois par la liste.
      const node = h(target, { key: [component, media?.id, media?.version, scenario, props.pageSize].join(':'), ...props, ...input, ...listeners })
      return trigger ? [h('button', { type: 'button', class: 'preview-trigger', onClick: () => hooks.onSet('open', true) }, trigger), node] : node
    },
  })
  const plugin = createSurgeMedia(configured
    ? { baseUrl: config.baseUrl, projectId: config.projectId, ...credentialOptions(request), locale, analytics: request.analytics }
    : { locale })
  app.use(plugin)
  app.mount(element)
  const client = plugin.context.client
  if (request.analytics && client) {
    // Inactif dès la création : Global Privacy Control (le navigateur le demande). Sinon, la réponse du projet.
    if (!client.analytics.enabled) hooks.onSignalStatus('gpc')
    else void client.project().then(project => hooks.onSignalStatus(project.componentSignal === true ? 'accepted' : 'refused'), () => {})
  }
  return {
    update(next) {
      current.value = next
      locale.value = next.locale
    },
    flush() {
      client?.analytics.flush()
    },
    unmount() {
      app.unmount()
      // Composant démonté (autre identifiant, statistiques coupées) : la file part, puis la mesure s'arrête.
      client?.analytics.flush()
      client?.analytics.disable()
    },
  }
}
