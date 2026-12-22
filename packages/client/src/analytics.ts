import type { Credential } from './credentials'
import type { Project } from './types'

/**
 * Signal des composants (core 0.4.0, architecture-analytics § 7) : vues et lectures mesurées dans le navigateur, puis
 * envoyées par lots à `POST /api/v1/projects/:projectId/events`. Désactivé par défaut ; activé, rien ne part tant que
 * le projet n'a pas confirmé qu'il accepte le signal (`componentSignal`). Ni cookie ni stockage local : une file en
 * mémoire, envoyée toutes les 10 s, quand la page passe en arrière-plan et quand elle se ferme (`sendBeacon`).
 */

/** Options du signal (`analytics` de `createSurgeClient`) ; `true` = valeurs par défaut. */
export interface AnalyticsOptions {
  /** Part des pages qui mesurent (0,01 à 1, 1 par défaut) : le serveur multiplie les compteurs par `1 / sampleRate`. */
  sampleRate?: number
  /** Vues : image, vignette ou lecteur visible à 50 % pendant 1 s, une fois par élément et par page (vrai par défaut). */
  views?: boolean
  /** Lectures d'une vidéo ou d'un son : première lecture, quartiles, fin, temps lu, erreurs (vrai par défaut). */
  playback?: boolean
  /** Ne rien mesurer quand le navigateur envoie Global Privacy Control (`navigator.globalPrivacyControl`) ; vrai par défaut. */
  respectPrivacySignals?: boolean
}

export type SignalEventType = 'view' | 'play' | 'q25' | 'q50' | 'q75' | 'complete' | 'watch' | 'error'

export interface SignalEvent {
  type: SignalEventType
  mediaId: string
  /** Secondes lues depuis le dernier envoi (`watch`). */
  seconds?: number
}

export interface SurgeAnalytics {
  /** Mesure active dans cette page (option, navigateur, échantillon, signal de confidentialité, réponse du projet). */
  readonly enabled: boolean
  readonly views: boolean
  readonly playback: boolean
  /** Compte une vue de `mediaId` quand `element` est visible à 50 % pendant 1 s (une fois) ; renvoie l'arrêt. */
  observeView: (element: Element, mediaId: string) => () => void
  /** Suit la lecture d'un `<video>` ou `<audio>` ; renvoie l'arrêt (le temps lu en attente est envoyé). */
  trackPlayback: (element: HTMLMediaElement, mediaId: string) => () => void
  /** Ajoute un événement à la file (composants d'une autre librairie). */
  record: (event: SignalEvent) => void
  /** Envoie la file tout de suite. */
  flush: () => void
  /** Arrête toute mesure et vide la file. */
  disable: () => void
}

/** Environnement du navigateur, remplaçable dans les tests. */
export interface AnalyticsEnvironment {
  now: () => number
  random: () => number
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
  sendBeacon?: (url: string, body: string) => boolean
  fetch?: typeof fetch
  IntersectionObserver?: typeof IntersectionObserver
  document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  window?: Pick<Window, 'addEventListener' | 'removeEventListener'>
  globalPrivacyControl?: boolean
}

export interface AnalyticsConfig {
  apiBaseUrl: string
  projectId: string
  credential: Credential
  /** Projet (mis en cache par le client) : `componentSignal` dit si le serveur accepte le signal. */
  project: () => Promise<Project>
  options: boolean | AnalyticsOptions | undefined
}

export const ANALYTICS_FLUSH_MS = 10_000
export const ANALYTICS_BATCH_SIZE = 100
export const VIEW_THRESHOLD = 0.5
export const VIEW_DELAY_MS = 1000
const QUARTILES = [[0.25, 'q25'], [0.5, 'q50'], [0.75, 'q75']] as const
/** Fin comptée à 98 % (un lecteur s'arrête parfois juste avant la dernière image). */
const COMPLETE_RATIO = 0.98

const NOOP = () => {}

/** Signal inactif : aucun observateur, aucun écouteur. */
export const DISABLED_ANALYTICS: SurgeAnalytics = {
  enabled: false,
  views: false,
  playback: false,
  observeView: () => NOOP,
  trackPlayback: () => NOOP,
  record: NOOP,
  flush: NOOP,
  disable: NOOP,
}

function browserEnvironment(): AnalyticsEnvironment | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  const nav = typeof navigator === 'undefined' ? undefined : navigator as Navigator & { globalPrivacyControl?: boolean }
  return {
    now: Date.now,
    random: Math.random,
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: handle => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
    sendBeacon: nav?.sendBeacon ? (url, body) => nav.sendBeacon(url, body) : undefined,
    fetch: typeof fetch === 'function' ? fetch.bind(globalThis) : undefined,
    IntersectionObserver: typeof IntersectionObserver === 'function' ? IntersectionObserver : undefined,
    document,
    window,
    globalPrivacyControl: nav?.globalPrivacyControl === true,
  }
}

/** Options effectives ; null = signal désactivé. */
export function resolveAnalyticsOptions(options: boolean | AnalyticsOptions | undefined): Required<AnalyticsOptions> | null {
  if (!options) return null
  const value = options === true ? {} : options
  const rate = typeof value.sampleRate === 'number' && Number.isFinite(value.sampleRate) ? value.sampleRate : 1
  const resolved = {
    sampleRate: Math.min(1, Math.max(0.01, rate)),
    views: value.views !== false,
    playback: value.playback !== false,
    respectPrivacySignals: value.respectPrivacySignals !== false,
  }
  return resolved.views || resolved.playback ? resolved : null
}

/** Somme des plages lues d'un élément (`played`), en secondes. */
export function playedSeconds(ranges: Pick<TimeRanges, 'length' | 'start' | 'end'>): number {
  let total = 0
  for (let index = 0; index < ranges.length; index++) total += Math.max(0, ranges.end(index) - ranges.start(index))
  return total
}

/** Signal des composants d'un client ; inactif hors navigateur, sans option, hors échantillon ou avec GPC. */
export function createSurgeAnalytics(config: AnalyticsConfig, environment: AnalyticsEnvironment | null = browserEnvironment()): SurgeAnalytics {
  const options = resolveAnalyticsOptions(config.options)
  const env = environment
  if (!options || !env || config.credential.kind === 'none') return DISABLED_ANALYTICS
  if (options.respectPrivacySignals && env.globalPrivacyControl) return DISABLED_ANALYTICS
  // Échantillon tiré une fois par page : hors échantillon, rien n'est observé.
  if (options.sampleRate < 1 && env.random() >= options.sampleRate) return DISABLED_ANALYTICS

  const url = `${config.apiBaseUrl}/projects/${encodeURIComponent(config.projectId)}/events`
  let active = true
  /** null : réponse du projet attendue ; true : signal accepté ; false : refusé (tout s'arrête). */
  let accepted: boolean | null = null
  let checking: Promise<void> | null = null
  let credentialValue: string | null = null
  let queue: SignalEvent[] = []
  let timer: unknown = null
  /** Temps lu en attente des lecteurs suivis, versé dans la file avant chaque envoi. */
  const pending = new Set<() => void>()
  const stops = new Set<() => void>()

  async function refreshCredential(): Promise<void> {
    const header = await config.credential.authorization().catch(() => null)
    credentialValue = header ? header.replace(/^Bearer\s+/i, '') : null
  }

  /** Projet et identifiant lus au premier événement (le projet vient en général du cache du client). */
  function check(): Promise<void> {
    checking ??= Promise.all([
      config.project().then(project => project.componentSignal === true, () => true),
      refreshCredential(),
    ]).then(([value]) => {
      accepted = value
      if (!value) disable()
      else if (queue.length) schedule()
    })
    return checking
  }

  function schedule(): void {
    if (timer !== null || !active) return
    timer = env!.setTimeout(() => {
      timer = null
      void send(false)
    }, ANALYTICS_FLUSH_MS)
  }

  function post(body: string, closing: boolean): void {
    // sendBeacon : seul envoi garanti quand la page se ferme ; requête simple (text/plain), sans preflight.
    if (env!.sendBeacon?.(url, body)) return
    void env!.fetch?.(url, { method: 'POST', body, keepalive: closing, credentials: 'omit', headers: { 'Content-Type': 'text/plain' } }).catch(NOOP)
  }

  /** Vide la file par lots de 100 ; `closing` : page cachée ou fermée (aucune attente possible). */
  async function send(closing: boolean): Promise<void> {
    for (const commit of pending) commit()
    if (!queue.length || !active) return
    if (accepted === null) {
      if (closing) void check()
      else await check()
    }
    if (accepted === false || !active) return
    if (!closing && config.credential.kind === 'delegated') await refreshCredential()
    if (!credentialValue) return
    const events = queue
    queue = []
    const field = config.credential.kind === 'publishable' ? 'key' : 'token'
    for (let start = 0; start < events.length; start += ANALYTICS_BATCH_SIZE) {
      const batch: Record<string, unknown> = { [field]: credentialValue, events: events.slice(start, start + ANALYTICS_BATCH_SIZE) }
      if (options!.sampleRate < 1) batch.sampleRate = options!.sampleRate
      post(JSON.stringify(batch), closing)
    }
  }

  function record(event: SignalEvent): void {
    if (!active || accepted === false) return
    queue.push(event)
    if (accepted === null) void check()
    else schedule()
  }

  const onVisibility = () => {
    if (env.document?.visibilityState === 'hidden') void send(true)
    else resumeViews()
  }
  const onPageHide = () => void send(true)
  env.document?.addEventListener('visibilitychange', onVisibility)
  env.window?.addEventListener('pagehide', onPageHide)

  // ─── Vues ───
  interface Watched { mediaId: string, visible: boolean, timer: unknown }
  const watched = new Map<Element, Watched>()
  const counted = new WeakMap<Element, Set<string>>()
  let observer: IntersectionObserver | null = null

  function startTimer(element: Element, entry: Watched): void {
    if (entry.timer !== null || env!.document?.visibilityState === 'hidden') return
    entry.timer = env!.setTimeout(() => {
      entry.timer = null
      if (!entry.visible || env!.document?.visibilityState === 'hidden') return
      let ids = counted.get(element)
      if (!ids) {
        ids = new Set()
        counted.set(element, ids)
      }
      ids.add(entry.mediaId)
      record({ type: 'view', mediaId: entry.mediaId })
      unobserve(element)
    }, VIEW_DELAY_MS)
  }

  function stopTimer(entry: Watched): void {
    if (entry.timer === null) return
    env!.clearTimeout(entry.timer)
    entry.timer = null
  }

  /** Page de nouveau visible : les éléments encore à l'écran repartent pour 1 s. */
  function resumeViews(): void {
    for (const [element, entry] of watched) if (entry.visible) startTimer(element, entry)
  }

  function unobserve(element: Element): void {
    const entry = watched.get(element)
    if (!entry) return
    stopTimer(entry)
    watched.delete(element)
    observer?.unobserve(element)
  }

  function observeView(element: Element, mediaId: string): () => void {
    if (!active || !options!.views || !env!.IntersectionObserver || counted.get(element)?.has(mediaId)) return NOOP
    observer ??= new env!.IntersectionObserver((entries) => {
      for (const item of entries) {
        const entry = watched.get(item.target)
        if (!entry) continue
        entry.visible = item.isIntersecting && item.intersectionRatio >= VIEW_THRESHOLD
        if (entry.visible) startTimer(item.target, entry)
        else stopTimer(entry)
      }
    }, { threshold: VIEW_THRESHOLD })
    unobserve(element)
    watched.set(element, { mediaId, visible: false, timer: null })
    observer.observe(element)
    const stop = () => {
      if (watched.get(element)?.mediaId === mediaId) unobserve(element)
      stops.delete(stop)
    }
    stops.add(stop)
    return stop
  }

  // ─── Lectures ───
  function trackPlayback(element: HTMLMediaElement, mediaId: string): () => void {
    if (!active || !options!.playback) return NOOP
    let played = false
    let completed = false
    let failed = false
    let sentSeconds = 0
    const reached = new Set<string>()

    /** Temps lu depuis le dernier envoi (secondes entières ; le reste attend le suivant). */
    const commit = () => {
      const seconds = Math.floor(playedSeconds(element.played) - sentSeconds)
      if (seconds < 1) return
      sentSeconds += seconds
      record({ type: 'watch', mediaId, seconds })
    }
    const complete = () => {
      if (completed) return
      completed = true
      record({ type: 'complete', mediaId })
    }
    const onPlaying = () => {
      if (played) return
      played = true
      record({ type: 'play', mediaId })
    }
    const onTimeUpdate = () => {
      const { duration, currentTime } = element
      if (!played || !Number.isFinite(duration) || duration <= 0) return
      const ratio = currentTime / duration
      for (const [threshold, type] of QUARTILES) {
        if (ratio >= threshold && !reached.has(type)) {
          reached.add(type)
          record({ type, mediaId })
        }
      }
      if (ratio >= COMPLETE_RATIO) complete()
    }
    const onPause = () => commit()
    const onEnded = () => {
      complete()
      commit()
    }
    // Erreur de l'élément (décodage, flux), ou de sa dernière source (plus aucun repli) ; une fois par élément.
    const onError = (event: Event) => {
      const target = event.target
      const lastSource = typeof (target as Element | null)?.matches === 'function'
        && (target as Element).matches('source') && !(target as Element).nextElementSibling
      if (failed || (target !== element && !lastSource)) return
      failed = true
      record({ type: 'error', mediaId })
    }
    element.addEventListener('playing', onPlaying)
    element.addEventListener('timeupdate', onTimeUpdate)
    element.addEventListener('pause', onPause)
    element.addEventListener('ended', onEnded)
    element.addEventListener('error', onError, true)
    pending.add(commit)

    const stop = () => {
      element.removeEventListener('playing', onPlaying)
      element.removeEventListener('timeupdate', onTimeUpdate)
      element.removeEventListener('pause', onPause)
      element.removeEventListener('ended', onEnded)
      element.removeEventListener('error', onError, true)
      pending.delete(commit)
      commit()
      stops.delete(stop)
    }
    stops.add(stop)
    return stop
  }

  function disable(): void {
    if (!active) return
    for (const stop of [...stops]) stop()
    active = false
    queue = []
    pending.clear()
    if (timer !== null) env!.clearTimeout(timer)
    timer = null
    observer?.disconnect()
    observer = null
    env!.document?.removeEventListener('visibilitychange', onVisibility)
    env!.window?.removeEventListener('pagehide', onPageHide)
  }

  return {
    get enabled() {
      return active
    },
    views: options.views,
    playback: options.playback,
    observeView,
    trackPlayback,
    record,
    flush: () => void send(false),
    disable,
  }
}
