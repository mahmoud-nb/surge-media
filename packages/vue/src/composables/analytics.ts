import { type Ref, watch } from 'vue'
import { useSurgeMedia } from '../context'

/**
 * Signal des composants (core 0.4.0) : vue de l'élément (visible à 50 % pendant 1 s) et lecture d'un lecteur, par
 * `client.analytics`. Rien sans l'option `analytics`, ni pendant le rendu serveur ; un nouvel élément ou un autre média
 * relance la mesure, le démontage l'arrête (temps lu en attente envoyé).
 */
export function useViewSignal(mediaId: () => string, element: Ref<Element | null>): void {
  const analytics = useSurgeMedia().client?.analytics
  if (!analytics?.enabled || !analytics.views) return
  watch([element, mediaId], ([target, id], _previous, onCleanup) => {
    if (target) onCleanup(analytics.observeView(target, id))
  }, { immediate: true, flush: 'post' })
}

export function usePlaybackSignal(mediaId: () => string, element: Ref<HTMLMediaElement | null>, enabled: () => boolean = () => true): void {
  const analytics = useSurgeMedia().client?.analytics
  if (!analytics?.enabled || !analytics.playback) return
  watch([element, mediaId, enabled], ([target, id, on], _previous, onCleanup) => {
    if (target && on) onCleanup(analytics.trackPlayback(target, id))
  }, { immediate: true, flush: 'post' })
}
