import { runAnalyticsMaintenance } from '../lib/analytics/maintenance'
import { sendDueStatsReports } from '../lib/analytics/report'
import { useAnalyticsSettings } from '../lib/analytics/settings'
import { isWorkerRole } from '../lib/video-processing/settings'
import { log } from '../lib/log'

const INTERVAL_MS = 60 * 60_000

/**
 * Cumul et rétention des statistiques (server/lib/analytics/maintenance.ts) : une minute après le démarrage puis
 * toutes les heures, sur le serveur web seulement. Plusieurs instances peuvent la lancer en même temps (chaque lot
 * est cumulé une seule fois). Envoie ensuite les rapports mensuels dus (report.ts). Statistiques coupées : rien ne
 * tourne, les données restent jusqu'à leur purge.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender || isWorkerRole() || !useAnalyticsSettings().enabled) return
  const run = () => {
    runAnalyticsMaintenance()
      .catch((error: unknown) => log.error('stats.maintenance.failed', {}, error))
      .then(() => sendDueStatsReports())
      .catch((error: unknown) => log.error('stats.reports.failed', {}, error))
  }
  const first = setTimeout(run, 60_000)
  const timer = setInterval(run, INTERVAL_MS)
  first.unref()
  timer.unref()
  nitroApp.hooks.hook('close', () => {
    clearTimeout(first)
    clearInterval(timer)
  })
})
