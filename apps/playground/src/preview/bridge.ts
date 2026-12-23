import type { Media } from '@surge-media/client'
import type { DocCredential } from '../docs/schema'
import type { Locale } from '../i18n'

/**
 * Protocole entre le playground et l'iframe de l'aperçu (architecture-playground.md, § 4.3, PG7). Même origine :
 * chaque message est vérifié (origine, fenêtre émettrice, canal) ; les valeurs sont clonées (`postMessage`), donc
 * des objets simples, jamais des proxys réactifs.
 */
export const CHANNEL = 'surge-playground/1'

export type PreviewTheme = 'light' | 'dark'
export type PreviewBackground = 'plain' | 'checker'

/** Ce que l'iframe doit rendre. */
export interface RenderRequest {
  component: string
  props: Record<string, unknown>
  /** Média choisi, scénario appliqué. */
  media: Media | null
  /** Tous les médias de l'atelier (`mediaProp: 'list'`). */
  items: Media[]
  /** Prop qui reçoit le média (`processing` : son état de traitement ; `list` : tous) ; null : aucune (`SmUploader`). */
  mediaProp: 'media' | 'processing' | 'list' | null
  /** Texte du bouton qui met la prop `open` à vrai (fenêtre fermée au départ) ; null : pas de bouton. */
  trigger: string | null
  /** Scénario simulé (`real` : données réelles) : un autre scénario remonte le composant. */
  scenario: string
  /** Événements du composant à relayer (journal de l'inspecteur). */
  events: string[]
  locale: Locale
  theme: PreviewTheme
  background: PreviewBackground
  credential: DocCredential
  /** Signal des composants (option `analytics`, core 0.4.0) : vues et lectures envoyées par lots. */
  analytics: boolean
}

export interface PreviewResource {
  url: string
  element: 'img' | 'video' | 'audio'
  /**
   * Largeur du fichier lui-même, 0 si inconnue. Pas le `naturalWidth` de l'élément : avec un srcset en largeurs, il
   * est corrigé par la densité choisie et vaut à peu près la largeur affichée.
   */
  fileWidth: number
}

/** Lot du signal envoyé par les composants (sans l'identifiant), montré par l'inspecteur. */
export interface SignalBatch {
  events: { type: string, mediaId: string, seconds?: number }[]
  sampleRate?: number
}

/** État du signal dans l'aperçu : accepté par le serveur, refusé (ou core antérieur à 0.4.0), coupé par GPC. */
export type SignalStatus = 'accepted' | 'refused' | 'gpc'

export type ParentMessage
  = | { channel: typeof CHANNEL, type: 'render', request: RenderRequest }
    // « Envoyer maintenant » de l'inspecteur : la file du signal part sans attendre les 10 s.
    | { channel: typeof CHANNEL, type: 'flush' }

export type PreviewMessage
  = | { channel: typeof CHANNEL, type: 'ready' }
    | { channel: typeof CHANNEL, type: 'event', name: string, payload: unknown, at: number }
    // HTML du composant, déjà indenté par l'iframe (formatNodes) : le parent ne le relit pas.
    | { channel: typeof CHANNEL, type: 'rendered', html: string }
    | { channel: typeof CHANNEL, type: 'resources', items: PreviewResource[] }
    // `overlay` : une fenêtre du composant est ouverte ; elle remplit le cadre, qui doit être visible.
    | { channel: typeof CHANNEL, type: 'size', height: number, overlay: boolean }
    // Bouton de l'aperçu (`trigger`) : la prop change comme depuis le panneau, sans événement du composant.
    | { channel: typeof CHANNEL, type: 'set', name: string, value: unknown }
    | { channel: typeof CHANNEL, type: 'signal', batch: SignalBatch, at: number }
    | { channel: typeof CHANNEL, type: 'signal-status', status: SignalStatus }

type Distribute<T> = T extends unknown ? Omit<T, 'channel'> : never

export function send<T extends ParentMessage | PreviewMessage>(target: Window, message: Distribute<T>): void {
  target.postMessage({ channel: CHANNEL, ...message }, location.origin)
}

/** Message valide : même origine, fenêtre attendue, canal du playground. */
export function accept<T extends ParentMessage | PreviewMessage>(event: MessageEvent, from: Window | null | undefined): T | null {
  if (event.origin !== location.origin || !from || event.source !== from) return null
  const data = event.data as { channel?: unknown, type?: unknown } | null
  return data && data.channel === CHANNEL && typeof data.type === 'string' ? event.data as T : null
}

/**
 * Charge utile d'un événement réduite à un objet clonable et lisible : un `Event` devient son type et sa cible,
 * le reste passe par JSON (les `Media` restent lisibles, les fonctions disparaissent).
 */
export function summarizePayload(payload: unknown): unknown {
  if (typeof Event !== 'undefined' && payload instanceof Event) {
    const target = payload.target as (Element & { currentSrc?: string }) | null
    return { type: payload.type, target: target?.tagName?.toLowerCase(), currentSrc: target?.currentSrc || undefined }
  }
  try {
    return JSON.parse(JSON.stringify(payload ?? null)) as unknown
  }
  catch {
    return String(payload)
  }
}
