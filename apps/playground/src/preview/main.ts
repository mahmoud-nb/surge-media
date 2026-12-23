import '@surge-media/vue/style.css'
import './preview.css'
import { type AdapterHooks, mount, type MountedPreview } from './adapters/vue'
import { formatNodes } from '../workbench/format-html'
import { accept, type ParentMessage, type PreviewResource, type RenderRequest, send, type SignalBatch, summarizePayload } from './bridge'

/**
 * Iframe de l'aperçu (PG7) : reçoit `render` du playground, monte le composant avec l'adaptateur du framework, et
 * renvoie le HTML rendu, les fichiers réellement chargés (`currentSrc`), les événements et sa hauteur.
 */
const root = document.getElementById('preview')!
const parentWindow = window.parent
let mounted: MountedPreview | null = null
let credential: RenderRequest['credential'] | null = null
let analytics = false
let frame = 0

const hooks: AdapterHooks = {
  onEvent(name, payload) {
    send(parentWindow, { type: 'event', name, payload: summarizePayload(payload), at: Date.now() })
  },
  onSet(name, value) {
    send(parentWindow, { type: 'set', name, value })
  },
  onSignalStatus(status) {
    send(parentWindow, { type: 'signal-status', status })
  },
}

// Signal des composants : chaque lot part par `sendBeacon` ; une copie, sans l'identifiant, va à l'inspecteur.
const beacon = typeof navigator.sendBeacon === 'function' ? navigator.sendBeacon.bind(navigator) : null
if (beacon) {
  navigator.sendBeacon = (url, data) => {
    if (typeof data === 'string' && String(url).endsWith('/events')) {
      try {
        const { events, sampleRate } = JSON.parse(data) as SignalBatch
        send(parentWindow, { type: 'signal', batch: { events, sampleRate }, at: Date.now() })
      }
      catch {}
    }
    return beacon(url, data)
  }
}

const fileWidths = new Map<string, Promise<number>>()

/** Largeur réelle d'un fichier image : relu sans srcset (déjà dans le cache du navigateur). */
function imageFileWidth(url: string): Promise<number> {
  let width = fileWidths.get(url)
  if (!width) {
    const probe = new Image()
    probe.src = url
    width = probe.decode().then(() => probe.naturalWidth, () => 0)
    fileWidths.set(url, width)
  }
  return width
}

function resources(): Promise<PreviewResource[]> {
  const items: Promise<PreviewResource>[] = []
  for (const image of root.querySelectorAll('img')) {
    if (image.currentSrc && image.complete && image.naturalWidth > 0) {
      const url = image.currentSrc
      items.push(imageFileWidth(url).then(fileWidth => ({ url, element: 'img', fileWidth })))
    }
  }
  for (const media of root.querySelectorAll<HTMLVideoElement | HTMLAudioElement>('video, audio')) {
    if (media.currentSrc) {
      const video = media instanceof HTMLVideoElement
      items.push(Promise.resolve({ url: media.currentSrc, element: video ? 'video' : 'audio', fileWidth: video ? media.videoWidth : 0 }))
    }
  }
  return Promise.all(items)
}

let reportId = 0

async function report() {
  const current = ++reportId
  // Mis en forme ici, sur le DOM vivant : le parent n'a rien à relire (CSP `style-src-attr`, § 19).
  send(parentWindow, { type: 'rendered', html: formatNodes(root.childNodes) })
  const items = await resources()
  if (current === reportId) send(parentWindow, { type: 'resources', items })
}

function scheduleReport() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => void report())
}

function apply(request: RenderRequest) {
  const html = document.documentElement
  html.classList.toggle('dark', request.theme === 'dark')
  html.classList.toggle('light', request.theme === 'light')
  html.dataset.background = request.background
  html.lang = request.locale
  document.title = request.component
  if (mounted && (credential !== request.credential || analytics !== request.analytics)) {
    mounted.unmount()
    mounted = null
  }
  if (mounted) {
    mounted.update(request)
  }
  else {
    mounted = mount(root, request, hooks)
    credential = request.credential
    analytics = request.analytics
  }
  scheduleReport()
}

window.addEventListener('message', (event) => {
  const message = accept<ParentMessage>(event, parentWindow)
  if (message?.type === 'render') apply(message.request)
  else if (message?.type === 'flush') mounted?.flush()
})

// Fichiers chargés (srcset choisi par le navigateur), repli après une erreur, changements du rendu.
root.addEventListener('load', scheduleReport, true)
root.addEventListener('error', scheduleReport, true)
new MutationObserver(scheduleReport).observe(root, { subtree: true, childList: true, attributes: true })

/** Hauteur du cadre pendant qu'une fenêtre du composant est ouverte : elle en prend toute la place. */
const OVERLAY_HEIGHT = 600

// Hauteur du contenu (pas celle de la fenêtre, pour pouvoir rétrécir) : le cadre suit.
function sendSize() {
  const overlay = root.querySelector('dialog[open]') !== null
  send(parentWindow, { type: 'size', height: overlay ? OVERLAY_HEIGHT : Math.ceil(document.body.getBoundingClientRect().height), overlay })
}
new ResizeObserver(sendSize).observe(document.body)
new MutationObserver(sendSize).observe(root, { subtree: true, childList: true, attributeFilter: ['open'] })

// Largeur de l'iframe changée : le navigateur peut choisir un autre fichier du srcset.
window.addEventListener('resize', scheduleReport)

send(parentWindow, { type: 'ready' })
