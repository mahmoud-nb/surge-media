import { isProcessing } from '../processing'
import type { Media, MediaSource, TextTrack } from '../types'
import type { ImageSourceSet } from '../urls/image-sources'
import type { DisplaySettings } from './settings'
import { processingVisible } from './status'
import { thumbnailImageStyle, thumbnailSource } from './thumbnail'

/**
 * Logique d'un son dans le lecteur natif sans framework : sources (celles du serveur, sinon l'original), message sans
 * source lisible (format converti dont la version AAC n'est pas prête, core 0.5.0 et suivants), pochette,
 * transcription synchronisée et styles en ligne. Les navigateurs n'affichent pas les répliques d'un `<audio>` : la
 * piste choisie est chargée en mode `hidden`, ses répliques sont lues dans `track.cues` et listées à côté du lecteur,
 * chacune comme un bouton qui place la lecture à son début ; `cuechange` suit la réplique en cours (WCAG 1.2.1).
 */

/** Sources de lecture : celles du serveur (0.2.0 et suivantes), sinon le fichier original avec son type. */
export function audioSources(media: Pick<Media, 'sources' | 'url' | 'mimeType' | 'size'>): MediaSource[] {
  if (media.sources.length > 0) return media.sources
  return [{ url: media.url, type: media.mimeType, width: null, height: null, bitrate: null, size: media.size, rendition: null }]
}

/**
 * Le lecteur a-t-il quelque chose à lire ? Non pour un format converti (AIFF, WMA…) sans version AAC : conversion en
 * attente, en cours ou en échec. Montrer alors `audioMessageKey` et l'état du traitement à la place du lecteur.
 */
export function audioPlayable(media: Pick<Media, 'sources' | 'processing'>): boolean {
  return media.sources.length > 0 || !processingVisible(media.processing)
}

/**
 * Message d'un son qui ne se lit pas ici : « sera lisible dès que… » pendant la préparation (format converti, ou
 * original que ce navigateur ne lit pas), sinon « ne peut pas être lu ».
 */
export function audioMessageKey(media: Pick<Media, 'processing'>): 'audio.unavailable' | 'audio.noSource' {
  return isProcessing(media) ? 'audio.noSource' : 'audio.unavailable'
}

/** Pochette carrée de `size` pixels CSS (recadrée sur le point d'intérêt) ; null pour un son sans pochette. */
export function audioCoverSource(media: Media, size: number, display: DisplaySettings): ImageSourceSet | null {
  return media.poster && media.urlTemplate ? thumbnailSource(media, size, display) : null
}

/** Pochette : carré fixe, recadrée sur le point d'intérêt. */
export function audioCoverStyle(media: Pick<Media, 'kind' | 'width' | 'height' | 'focalPoint' | 'poster'>, size: number) {
  return { ...thumbnailImageStyle(media), flex: 'none', width: `${size}px`, height: `${size}px` } as const
}

/** Pistes proposées par la transcription : transcriptions (`captions`) et traductions (`subtitles`). */
export function transcriptTracks(tracks: readonly TextTrack[]): TextTrack[] {
  return tracks.filter(track => track.kind === 'captions' || track.kind === 'subtitles')
}

/** Piste montrée d'abord : la transcription par défaut, sinon une piste par défaut, sinon une transcription, sinon la première. */
export function initialTranscriptTrack(tracks: readonly TextTrack[]): TextTrack | null {
  const list = transcriptTracks(tracks)
  return list.find(track => track.default && track.kind === 'captions')
    ?? list.find(track => track.default)
    ?? list.find(track => track.kind === 'captions')
    ?? list[0]
    ?? null
}

/** Réplique de la transcription. */
export interface TranscriptCue {
  /** Début, en secondes. */
  start: number
  /** Intervenant (balise `<v Nom>` du WebVTT), sinon null. */
  speaker: string | null
  /** Texte sans balises, espaces réduits. */
  text: string
}

/** Intervenant d'une réplique WebVTT : nom de sa première balise de voix (`<v Nom>` ou `<v.classe Nom>`), sinon null. */
export function cueSpeaker(text: string): string | null {
  // Lecture linéaire (pas d'expression régulière : pas de retour arrière sur un texte venu du fichier).
  let from = 0
  for (;;) {
    const start = text.indexOf('<v', from)
    if (start < 0) return null
    const end = text.indexOf('>', start)
    if (end < 0) return null
    const tag = text.slice(start + 2, end)
    const first = tag[0]
    if (first === '.' || (first !== undefined && /\s/.test(first))) {
      const space = tag.search(/\s/)
      const name = space < 0 ? '' : tag.slice(space).trim()
      if (name) return name
    }
    from = start + 2
  }
}

/** Texte hors balises (`<…>`), lu caractère par caractère ; une balise non fermée est retirée jusqu'à la fin. */
function stripTags(text: string): string {
  let out = ''
  let inTag = false
  for (const char of text) {
    if (inTag) {
      if (char === '>') inTag = false
    }
    else if (char === '<') {
      inTag = true
    }
    else {
      out += char
    }
  }
  return out
}

/** Texte d'une réplique WebVTT sans balises ni entités (décodées par le navigateur), espaces et retours réduits. */
export function cueText(cue: TextTrackCue): string {
  const vtt = cue as Partial<VTTCue>
  const text = typeof vtt.getCueAsHTML === 'function'
    ? vtt.getCueAsHTML().textContent ?? ''
    : stripTags(vtt.text ?? '')
  return text.replace(/\s+/g, ' ').trim()
}

/** Réplique lisible d'une réplique du navigateur. */
export function transcriptCue(cue: TextTrackCue): TranscriptCue {
  return { start: cue.startTime, speaker: cueSpeaker((cue as Partial<VTTCue>).text ?? ''), text: cueText(cue) }
}

/**
 * Index de la réplique en cours dans `cues` : parmi les répliques actives, la dernière commencée (deux répliques
 * qui se chevauchent, ou une limite exacte : la précédente finit où la suivante commence) ; -1 sans réplique active.
 */
export function activeCueIndex(cues: ArrayLike<TextTrackCue> | null, active: ArrayLike<TextTrackCue> | null): number {
  if (!cues || !active || active.length === 0) return -1
  let latest: TextTrackCue | null = null
  for (const cue of Array.from(active)) {
    if (!latest || cue.startTime >= latest.startTime) latest = cue
  }
  return latest ? Array.from(cues).indexOf(latest) : -1
}

export interface TranscriptCallbacks {
  /** Répliques de la piste, une fois chargée. */
  onCues: (cues: TranscriptCue[]) => void
  /** Réplique en cours (index dans les répliques), -1 sans réplique. */
  onActive: (index: number) => void
  /** Piste introuvable dans le lecteur, ou fichier illisible. */
  onError: () => void
}

/** Lien entre la transcription et le lecteur : à arrêter avant d'en créer un autre ou au démontage. */
export type TranscriptBinding = () => void

/**
 * Lie la transcription à une piste du lecteur, retrouvée par son attribut `data-track-id` : elle seule passe en mode
 * `hidden` (les autres transcriptions et traductions sont désactivées, les chapitres restent tels quels), ses
 * répliques sont rendues une fois chargées, puis la réplique en cours à chaque `cuechange`.
 */
export function bindTranscript(player: HTMLMediaElement, trackId: string, callbacks: TranscriptCallbacks): TranscriptBinding {
  const elements = Array.from(player.querySelectorAll<HTMLTrackElement>('track[data-track-id]'))
  const element = elements.find(candidate => candidate.dataset.trackId === trackId)
  if (!element) {
    callbacks.onError()
    return () => {}
  }
  for (const other of elements) {
    if (other !== element && (other.kind === 'captions' || other.kind === 'subtitles')) other.track.mode = 'disabled'
  }
  const textTrack = element.track
  textTrack.mode = 'hidden'

  const update = () => callbacks.onActive(activeCueIndex(textTrack.cues, textTrack.activeCues))
  const read = () => {
    callbacks.onCues(Array.from(textTrack.cues ?? []).map(transcriptCue))
    update()
  }
  const failed = () => callbacks.onError()
  textTrack.addEventListener('cuechange', update)
  // 2 = LOADED, 3 = ERROR (constantes de HTMLTrackElement, absentes de certains environnements de rendu).
  if (element.readyState === 2) read()
  else if (element.readyState === 3) failed()
  else {
    element.addEventListener('load', read)
    element.addEventListener('error', failed)
  }
  return () => {
    textTrack.removeEventListener('cuechange', update)
    element.removeEventListener('load', read)
    element.removeEventListener('error', failed)
  }
}

/**
 * Fait défiler la liste jusqu'à la réplique en cours quand elle sort de la zone visible (sans animation), sauf
 * quand le focus est dans la liste : la lecture au clavier n'est jamais dérangée.
 */
export function revealActiveCue(list: HTMLElement, index: number): void {
  if (index < 0 || list.contains(document.activeElement)) return
  const item = list.children[index] as HTMLElement | undefined
  if (!item) return
  const itemBox = item.getBoundingClientRect()
  const listBox = list.getBoundingClientRect()
  if (itemBox.top < listBox.top || itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.top - listBox.top - 8
}

/** Conteneur du son : lecteur (avec la pochette) puis transcription. */
export const AUDIO_FRAME_STYLE = { display: 'grid', gap: '0.75rem', maxWidth: '100%' } as const

/** Ligne de la pochette et du lecteur. */
export const AUDIO_MAIN_STYLE = { display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: '0' } as const

/** Lecteur : toute la largeur disponible. */
export const AUDIO_PLAYER_STYLE = { display: 'block', flex: '1 1 auto', width: '100%', minWidth: '0' } as const

/** Liste des répliques : hauteur bornée, défilement. */
export const TRANSCRIPT_LIST_STYLE = { listStyle: 'none', margin: '0', padding: '0', maxHeight: '20rem', overflowY: 'auto' } as const

/**
 * Réplique (bouton) : horodatage et texte côte à côte ; la réplique en cours est en gras (pas seulement une couleur :
 * le thème ajoute un fond et un filet). L'apparence du bouton est laissée au thème, comme celle des autres boutons.
 */
export function transcriptCueStyle(active: boolean) {
  return { display: 'flex', gap: '0.75rem', width: '100%', textAlign: 'left', fontWeight: active ? '600' : undefined } as const
}

/** Horodatage d'une réplique : chiffres alignés, jamais réduit. */
export const TRANSCRIPT_TIME_STYLE = { flex: 'none', fontVariantNumeric: 'tabular-nums' } as const
