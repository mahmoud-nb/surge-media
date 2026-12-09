const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/**
 * Prochaine remise à zéro de la démo après `nowMs` : créneaux de `intervalMinutes` alignés sur minuit UTC, le
 * dernier de la journée tombant à minuit si l'intervalle ne divise pas 1 440 (même calendrier que le core,
 * `nextDemoReset` de apps/core/shared/utils/demo.ts, sans l'écart minimal propre au démarrage du serveur).
 */
export function nextDemoReset(nowMs: number, intervalMinutes: number): number {
  const step = Math.max(1, Math.round(intervalMinutes)) * MINUTE_MS
  const dayStart = Math.floor(nowMs / DAY_MS) * DAY_MS
  const slot = dayStart + (Math.floor((nowMs - dayStart) / step) + 1) * step
  return Math.min(slot, dayStart + DAY_MS)
}
