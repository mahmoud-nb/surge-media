import type { Media } from '../types'

/**
 * Streaming adaptatif HLS d'une vidéo (phase D4 du serveur, contrat `Media.streaming`), sans framework :
 *   1. pas de streaming (ou `off`) → lecture progressive (`sources`) ;
 *   2. lecture **native** quand le navigateur l'annonce (`canPlayType`) : Safari, iOS, Android, Chrome et Edge
 *      récents ; aucun script de plus, AirPlay et image dans l'image natifs ;
 *   3. sinon **hls.js**, chargé à la demande (`import('hls.js')`, découpé en morceau à part par les outils de
 *      construction) quand Media Source Extensions existe : Firefox, Chromium ancien ;
 *   4. sinon la lecture progressive.
 * Une lecture par hls.js qui échoue pour de bon (jeton échu pendant une longue pause, réseau perdu) se détache
 * et rend la main : le composant revient aux sources progressives. Les sous-titres de la liste principale sont
 * ignorés par hls.js (`enableWebVTT: false`) : le composant garde ses éléments `<track>`, jamais en double.
 */

/** Type MIME d'une liste HLS. */
export const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl'

/** Choix demandé : `auto` (natif d'abord, puis hls.js), `native` seulement, `hlsjs` d'abord, ou `off`. */
export type StreamingMode = 'auto' | 'native' | 'hlsjs' | 'off'

/** Lecture retenue pour un lecteur. */
export type StreamingPlayback = 'native' | 'hlsjs' | 'progressive'

/** Ce que sait faire le navigateur pour ce lecteur. */
export interface StreamingEnvironment {
  /** `canPlayType('application/vnd.apple.mpegurl')` n'est pas vide. */
  native: boolean
  /** Media Source Extensions (ou ManagedMediaSource d'iOS 17.1+) disponible : hls.js peut lire. */
  mse: boolean
}

/** Adresse de la liste principale d'une vidéo, ou null sans streaming (serveur antérieur compris). */
export function streamingUrl(media: Pick<Media, 'streaming'>): string | null {
  return media.streaming?.hls.url ?? null
}

/** Capacités du navigateur pour un élément `<video>` (fausses hors navigateur : rendu serveur). */
export function streamingEnvironment(video?: Pick<HTMLVideoElement, 'canPlayType'> | null): StreamingEnvironment {
  if (typeof window === 'undefined') return { native: false, mse: false }
  const element = video ?? (typeof document === 'undefined' ? null : document.createElement('video'))
  const scope = window as unknown as Record<string, unknown>
  return {
    native: Boolean(element && element.canPlayType(HLS_MIME_TYPE) !== ''),
    mse: typeof scope.ManagedMediaSource === 'function' || typeof scope.MediaSource === 'function',
  }
}

/** Lecture retenue (pure, testée) : voir l'en-tête. */
export function streamingPlayback(media: Pick<Media, 'streaming'>, mode: StreamingMode, environment: StreamingEnvironment): StreamingPlayback {
  if (!streamingUrl(media) || mode === 'off') return 'progressive'
  if (mode === 'native') return environment.native ? 'native' : 'progressive'
  if (mode === 'hlsjs') return environment.mse ? 'hlsjs' : environment.native ? 'native' : 'progressive'
  if (environment.native) return 'native'
  return environment.mse ? 'hlsjs' : 'progressive'
}

/** Partie d'hls.js utilisée ici (types de la bibliothèque non exigés par ce paquet). */
export interface HlsInstance {
  loadSource: (url: string) => void
  attachMedia: (media: HTMLMediaElement) => void
  on: (event: string, listener: (event: string, data: { fatal?: boolean, type?: string, details?: string }) => void) => void
  destroy: () => void
}

export interface HlsConstructor {
  new (config?: Record<string, unknown>): HlsInstance
  isSupported: () => boolean
  Events: { ERROR: string }
}

/** Chargement d'hls.js : import dynamique par défaut (morceau à part), remplaçable (tests, version fournie par l'application). */
export type HlsLoader = () => Promise<HlsConstructor>

const defaultLoader: HlsLoader = async () => {
  const module = await import('hls.js') as unknown as { default: HlsConstructor }
  return module.default
}

export interface AttachStreamingOptions {
  /** Appelé quand la lecture par hls.js échoue pour de bon : revenir aux sources progressives. */
  onFatal?: (details: string) => void
  /** hls.js à utiliser (import dynamique par défaut). */
  loadHls?: HlsLoader
  /** Réglages ajoutés à ceux d'hls.js (`enableWebVTT: false` reste imposé). */
  hlsConfig?: Record<string, unknown>
}

/** Lecture par hls.js en cours : à détacher quand le lecteur disparaît ou change de vidéo. */
export interface StreamingHandle {
  detach: () => void
}

/**
 * Lit la liste principale avec hls.js dans `video` (la lecture native, elle, passe par un simple `<source>`
 * placé en premier). Renvoie null si hls.js est indisponible ou ne sait pas lire ici : le composant garde la
 * lecture progressive.
 */
export async function attachHlsStreaming(video: HTMLMediaElement, url: string, options: AttachStreamingOptions = {}): Promise<StreamingHandle | null> {
  let Hls: HlsConstructor
  try {
    Hls = await (options.loadHls ?? defaultLoader)()
  }
  catch {
    return null
  }
  if (!Hls.isSupported()) return null
  const hls = new Hls({ ...options.hlsConfig, enableWebVTT: false })
  let detached = false
  const detach = () => {
    if (detached) return
    detached = true
    hls.destroy()
  }
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (!data?.fatal || detached) return
    detach()
    options.onFatal?.(data.details ?? data.type ?? 'fatal')
  })
  hls.loadSource(url)
  hls.attachMedia(video)
  return { detach }
}
