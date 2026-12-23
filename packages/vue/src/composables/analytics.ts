import { inject, type InjectionKey, provide, type Ref, watch } from 'vue'
import { useSurgeMedia } from '../context'

const MUTED: InjectionKey<boolean> = Symbol('surge-media-signal-muted')

/**
 * Coupe le signal des composants placés dans celui-ci (navigateur de médias) : choisir une image n'est pas la regarder
 * (.claude/architecture-browse.md, ED53).
 */
export function muteSignal(): void {
  provide(MUTED, true)
}

/**
 * Signal des composants (core 0.4.0) : vue de l'élément (visible à 50 % pendant 1 s) et lecture d'un lecteur, par
 * `client.analytics`. Rien sans l'option `analytics`, ni pendant le rendu serveur ; un nouvel élément ou un autre média
 * relance la mesure, le démontage l'arrête (temps lu en attente envoyé).
 */
export function useViewSignal(mediaId: () => string, element: Ref<Element | null>): void {
  const analytics = useSurgeMedia().client?.analytics
  if (!analytics?.enabled || !analytics.views || inject(MUTED, false)) return
  watch([element, mediaId], ([target, id], _previous, onCleanup) => {
    if (target) onCleanup(analytics.observeView(target, id))
  }, { immediate: true, flush: 'post' })
}

export function usePlaybackSignal(mediaId: () => string, element: Ref<HTMLMediaElement | null>, enabled: () => boolean = () => true): void {
  const analytics = useSurgeMedia().client?.analytics
  if (!analytics?.enabled || !analytics.playback || inject(MUTED, false)) return
  watch([element, mediaId, enabled], ([target, id, on], _previous, onCleanup) => {
    if (target && on) onCleanup(analytics.trackPlayback(target, id))
  }, { immediate: true, flush: 'post' })
}
