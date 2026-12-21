import { hourKey } from '#shared/utils/analytics'

/**
 * Calendrier des statistiques (architecture-analytics § 6.5, AN7) : heures en UTC, jours et mois dans le fuseau
 * NUXT_ANALYTICS_TIMEZONE (IANA, défaut UTC). Les décalages horaires étant des multiples de 15 minutes, une fenêtre
 * d'un quart d'heure UTC appartient toujours à une seule heure UTC et à un seul jour du fuseau : le collecteur
 * calcule ses tranches une fois par fenêtre, jamais par requête.
 */

/** Durée d'une fenêtre du collecteur. */
export const WINDOW_MS = 15 * 60_000

export interface AnalyticsWindow {
  /** Début et fin (ms UTC, fin exclue). */
  start: number
  end: number
  hour: number
  day: number
}

export interface AnalyticsCalendar {
  timeZone: string
  /** Jour `AAAAMMJJ` d'un instant dans le fuseau. */
  dayKey: (ms: number) => number
  /** Fenêtre d'un quart d'heure contenant cet instant. */
  window: (ms: number) => AnalyticsWindow
}

/** Fuseau IANA reconnu par l'environnement (`UTC` compris). */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  }
  catch {
    return false
  }
}

export function createAnalyticsCalendar(timeZone: string): AnalyticsCalendar {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const dayKey = (ms: number): number => {
    let year = 0
    let month = 0
    let day = 0
    for (const part of format.formatToParts(ms)) {
      if (part.type === 'year') year = Number(part.value)
      else if (part.type === 'month') month = Number(part.value)
      else if (part.type === 'day') day = Number(part.value)
    }
    return (year * 100 + month) * 100 + day
  }
  return {
    timeZone: zone,
    dayKey,
    window: (ms) => {
      const start = Math.floor(ms / WINDOW_MS) * WINDOW_MS
      return { start, end: start + WINDOW_MS, hour: hourKey(start), day: dayKey(start) }
    },
  }
}
