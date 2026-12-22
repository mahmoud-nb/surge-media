import {
  ANALYTICS_MAX_VALUES,
  API_COUNTERS,
  ANALYTICS_OTHER_VALUE,
  MEDIA_COUNTERS,
  SPACE_COUNTERS,
  type AnalyticsDimension,
  type ApiTotals,
  type MediaCounter,
  type MediaTotals,
  type SpaceCounter,
  type SpaceTotals,
} from '#shared/utils/analytics'
import type { AnalyticsCalendar, AnalyticsWindow } from './calendar'

/**
 * Collecteur des statistiques, un par processus (architecture-analytics § 6.1, AN3) : des additions dans des `Map`
 * en mémoire, sans `await` ni accès à la base sur le chemin de la diffusion ; vidé toutes les minutes et à l'arrêt
 * (flush.ts). Les compteurs sont rangés par fenêtre d'un quart d'heure (calendar.ts) : une fenêtre écrit dans son
 * heure UTC et son jour du fuseau, sans calcul de date par requête.
 */

/** Médias distincts au plus par lot ; au-delà, seuls les totaux de l'espace sont comptés. */
export const MAX_MEDIA_PER_BATCH = 50_000

/** Lignes d'appels de l'API distinctes au plus par lot (identifiant × route × statut) ; au-delà, non comptées. */
export const MAX_API_ROWS_PER_BATCH = 20_000

export interface BreakdownCounters {
  requests: number
  bytes: number
}

/** Compteurs d'une fenêtre, prêts à écrire. */
export interface AnalyticsBatch {
  window: AnalyticsWindow
  spaces: Map<string, SpaceTotals>
  /** Clé `${mediaId}|${space}`. */
  media: Map<string, MediaTotals>
  /** Clé `${space}\u0000${dimension}\u0000${value}`. */
  breakdowns: Map<string, BreakdownCounters>
  /** Appels de l'API v1, clé `${space}\u0000${credential}\u0000${route}\u0000${status}`. */
  api: Map<string, ApiTotals>
  /** Médias servis (dernière diffusion). */
  served: Set<string>
  /** Échecs d'écriture consécutifs de ce lot. */
  attempts: number
}

/** Espace d'un média : « library » ou « project:<id> » (convention de CacheRevision). */
export function mediaSpace(projectId: string | null): string {
  return projectId ? `project:${projectId}` : 'library'
}

export function emptySpaceTotals(): SpaceTotals {
  return Object.fromEntries(SPACE_COUNTERS.map(counter => [counter, 0])) as SpaceTotals
}

export function emptyMediaTotals(): MediaTotals {
  return Object.fromEntries(MEDIA_COUNTERS.map(counter => [counter, 0])) as MediaTotals
}

export function emptyApiTotals(): ApiTotals {
  return { requests: 0, durationMs: 0, under100: 0, under500: 0, under2000: 0 }
}

/** Ajoute un appel de `durationMs` aux compteurs. */
export function addApiCall(totals: ApiTotals, durationMs: number): void {
  totals.requests++
  totals.durationMs += Math.max(0, Math.round(durationMs))
  if (durationMs <= 2000) {
    totals.under2000++
    if (durationMs <= 500) {
      totals.under500++
      if (durationMs <= 100) totals.under100++
    }
  }
}

export type CounterIncrements = Partial<Record<MediaCounter, number>>

export interface AnalyticsCollector {
  /** Ajoute aux compteurs d'un média (et de son espace). `mediaId` null : espace seulement. */
  add: (space: string, mediaId: string | null, increments: CounterIncrements, served?: boolean) => void
  /** Ajoute à une répartition de l'espace (bornée à 200 valeurs par jour). */
  breakdown: (space: string, dimension: AnalyticsDimension, value: string, requests: number, bytes: number) => void
  /** Un dérivé généré dans cet espace. */
  generation: (space: string) => void
  /** Un appel de l'API v1 terminé (AN-2). */
  apiCall: (space: string, credential: string, route: string, status: number, durationMs: number) => void
  /** Lots à écrire (fenêtres closes et fenêtre courante) ; le collecteur repart à vide. */
  drain: () => AnalyticsBatch[]
  /** Remet des lots dont l'écriture a échoué (fusionnés au vidage suivant). */
  restore: (batches: AnalyticsBatch[]) => void
  /** Médias ignorés faute de place depuis le dernier appel. */
  takeOverflow: () => number
}

function newBatch(window: AnalyticsWindow): AnalyticsBatch {
  return { window, spaces: new Map(), media: new Map(), breakdowns: new Map(), api: new Map(), served: new Set(), attempts: 0 }
}

/** Lot à écrire (les médias ne vont jamais sans leur espace). */
function hasCounters(batch: AnalyticsBatch): boolean {
  return batch.spaces.size > 0 || batch.breakdowns.size > 0 || batch.api.size > 0
}

export function createAnalyticsCollector(calendar: AnalyticsCalendar, now: () => number = Date.now): AnalyticsCollector {
  let current = newBatch(calendar.window(now()))
  let sealed: AnalyticsBatch[] = []
  let overflow = 0
  /** Valeurs déjà vues par jour, espace et dimension (borne de 200). */
  let seenDay = current.window.day
  let seen = new Map<string, Set<string>>()

  function batch(): AnalyticsBatch {
    const time = now()
    if (time >= current.window.end || time < current.window.start) {
      if (hasCounters(current)) sealed.push(current)
      current = newBatch(calendar.window(time))
      if (current.window.day !== seenDay) {
        seenDay = current.window.day
        seen = new Map()
      }
    }
    return current
  }

  function spaceTotals(target: AnalyticsBatch, space: string): SpaceTotals {
    let totals = target.spaces.get(space)
    if (!totals) {
      totals = emptySpaceTotals()
      target.spaces.set(space, totals)
    }
    return totals
  }

  return {
    add(space, mediaId, increments, served = false) {
      const target = batch()
      const totals = spaceTotals(target, space)
      for (const counter in increments) {
        const value = increments[counter as MediaCounter]
        // Quartiles et erreurs de lecture : par média seulement (SpaceUsage ne les a pas).
        if (value && counter in totals) totals[counter as SpaceCounter] += value
      }
      if (!mediaId) return
      const key = `${mediaId}|${space}`
      let media = target.media.get(key)
      if (!media) {
        if (target.media.size >= MAX_MEDIA_PER_BATCH) {
          overflow++
          return
        }
        media = emptyMediaTotals()
        target.media.set(key, media)
      }
      for (const counter in increments) {
        const value = increments[counter as MediaCounter]
        if (value) media[counter as MediaCounter] += value
      }
      if (served) target.served.add(mediaId)
    },

    breakdown(space, dimension, value, requests, bytes) {
      if (!requests && !bytes) return
      const target = batch()
      const scope = `${space}\u0000${dimension}`
      let values = seen.get(scope)
      if (!values) {
        values = new Set()
        seen.set(scope, values)
      }
      let kept = value
      if (!values.has(value)) {
        // Pays : liste ISO fermée (environ 250 codes), jamais de débordement.
        if (values.size >= ANALYTICS_MAX_VALUES && dimension !== 'country') kept = ANALYTICS_OTHER_VALUE
        else values.add(value)
      }
      const key = `${scope}\u0000${kept}`
      const counters = target.breakdowns.get(key)
      if (counters) {
        counters.requests += requests
        counters.bytes += bytes
      }
      else {
        target.breakdowns.set(key, { requests, bytes })
      }
      // Une répartition sans compteur d'espace (refus d'un média sans autre trafic) écrit quand même l'espace.
      spaceTotals(target, space)
    },

    generation(space) {
      spaceTotals(batch(), space).generations++
    },

    apiCall(space, credential, route, status, durationMs) {
      const target = batch()
      const key = `${space}\u0000${credential}\u0000${route}\u0000${status}`
      let totals = target.api.get(key)
      if (!totals) {
        if (target.api.size >= MAX_API_ROWS_PER_BATCH) {
          overflow++
          return
        }
        totals = emptyApiTotals()
        target.api.set(key, totals)
      }
      addApiCall(totals, durationMs)
    },

    drain() {
      batch()
      const out = sealed
      if (hasCounters(current)) out.push(current)
      sealed = []
      current = newBatch(current.window)
      return out
    },

    restore(batches) {
      for (const restored of batches) {
        const target = sealed.find(candidate => candidate.window.start === restored.window.start)
        if (!target) {
          sealed.push(restored)
          continue
        }
        mergeBatch(target, restored)
      }
    },

    takeOverflow() {
      const count = overflow
      overflow = 0
      return count
    },
  }
}

/** Ajoute `source` à `target` (même fenêtre). */
export function mergeBatch(target: AnalyticsBatch, source: AnalyticsBatch): void {
  for (const [space, totals] of source.spaces) {
    const existing = target.spaces.get(space)
    if (!existing) target.spaces.set(space, totals)
    else for (const counter of SPACE_COUNTERS) existing[counter] += totals[counter]
  }
  for (const [key, totals] of source.media) {
    const existing = target.media.get(key)
    if (!existing) target.media.set(key, totals)
    else for (const counter of MEDIA_COUNTERS) existing[counter] += totals[counter]
  }
  for (const [key, counters] of source.breakdowns) {
    const existing = target.breakdowns.get(key)
    if (!existing) target.breakdowns.set(key, counters)
    else {
      existing.requests += counters.requests
      existing.bytes += counters.bytes
    }
  }
  for (const [key, totals] of source.api) {
    const existing = target.api.get(key)
    if (!existing) target.api.set(key, totals)
    else for (const counter of API_COUNTERS) existing[counter] += totals[counter]
  }
  for (const id of source.served) target.served.add(id)
  target.attempts = Math.max(target.attempts, source.attempts)
}
