import type { SurgeClient } from '../client'
import { isSurgeApiError } from '../errors'
import { isProcessing } from '../processing'
import { DEFAULT_REFRESH_BEFORE_MS, refreshDelay } from '../refresh'
import type { Media } from '../types'

/** Intervalle entre deux relectures des vidéos et sons en préparation. */
export const FOLLOW_INTERVAL_MS = 5000

export interface MediaFollowerOptions {
  client: { media: Pick<SurgeClient['media'], 'getMany'> }
  /** Médias affichés au moment de la relecture. */
  items: () => readonly Media[]
  /** Médias relus ; `missing` : identifiants que l'API ne connaît plus (supprimés, hors de portée). */
  onRead: (media: ReadonlyMap<string, Media>, missing: ReadonlySet<string>) => void
}

export interface MediaFollower {
  /** À appeler quand les médias affichés changent : replanifie la prochaine relecture. */
  schedule: () => void
  stop: () => void
}

/**
 * Tient à jour un ensemble de médias affichés, avec une seule demande pour tous (lots de 100 identifiants de
 * `getMany`) : les médias privés 2 minutes avant la fin de leurs adresses signées, les vidéos et sons en
 * préparation toutes les 5 secondes. Onglet masqué : rien ne part, la relecture due attend son retour. Une erreur
 * passagère est réessayée de plus en plus tard ; un accès refusé (401, 403) arrête le suivi.
 */
export function createMediaFollower(options: MediaFollowerOptions): MediaFollower {
  let timer: ReturnType<typeof setTimeout> | null = null
  let controller: AbortController | null = null
  let retryDelay = 0
  let waiting = false

  /** Délai avant la prochaine relecture ; null si aucun média ne change avec le temps. */
  function nextDelay(items: readonly Media[]): number | null {
    let delay: number | null = null
    for (const media of items) {
      const own = isProcessing(media) ? FOLLOW_INTERVAL_MS : refreshDelay(media)
      if (own !== null && (delay === null || own < delay)) delay = own
    }
    return delay
  }

  function clear() {
    if (timer) clearTimeout(timer)
    timer = null
    if (waiting) document.removeEventListener('visibilitychange', onVisible)
    waiting = false
  }

  function onVisible() {
    if (document.hidden) return
    clear()
    void read()
  }

  function schedule() {
    // Une relecture en cours replanifie elle-même la suivante.
    if (controller) return
    clear()
    const delay = nextDelay(options.items())
    if (delay === null) return
    timer = setTimeout(() => void read(), Math.max(delay, retryDelay))
  }

  async function read() {
    clear()
    if (typeof document !== 'undefined' && document.hidden) {
      waiting = true
      document.addEventListener('visibilitychange', onVisible)
      return
    }
    // Échéances proches (une minute de plus que l'avance) réunies dans la même demande.
    const limit = Date.now() + DEFAULT_REFRESH_BEFORE_MS + 60_000
    const due = options.items().filter(media => isProcessing(media) || (media.urlExpiresAt !== null && Date.parse(media.urlExpiresAt) <= limit)).map(media => media.id)
    if (due.length === 0) return schedule()
    const current = new AbortController()
    controller = current
    try {
      const found = new Map((await options.client.media.getMany(due, { signal: current.signal })).map(media => [media.id, media]))
      if (current.signal.aborted) return
      retryDelay = 0
      controller = null
      options.onRead(found, new Set(due.filter(id => !found.has(id))))
    }
    catch (error) {
      if (current.signal.aborted) return
      controller = null
      if (isSurgeApiError(error) && (error.status === 401 || error.status === 403)) return
      const wanted = isSurgeApiError(error) ? (error.retryAfter ?? 0) * 1000 : 0
      retryDelay = Math.min(60_000, Math.max(FOLLOW_INTERVAL_MS * 2, retryDelay * 2, wanted))
    }
    schedule()
  }

  return {
    schedule,
    stop() {
      clear()
      controller?.abort()
      controller = null
      retryDelay = 0
    },
  }
}

/** Deux représentations d'un même média affichent-elles la même chose ? (une réponse 304 rend le même objet) */
export function sameMedia(a: Media, b: Media): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}
