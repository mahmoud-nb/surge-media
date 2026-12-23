import { flushAnalytics, refreshAnalyticsPreferences, useAnalytics } from '../lib/analytics/service'
import { log } from '../lib/log'

/** Vidage des compteurs (architecture-analytics § 6.1) : toutes les minutes. */
export const ANALYTICS_FLUSH_MS = 60_000

/**
 * Statistiques de diffusion : vidage du collecteur de ce processus chaque minute (serveur web et processus de
 * travail, qui génère aussi des dérivés) et à l'arrêt propre (crochet `close`). Un arrêt brutal perd au plus une
 * minute de compteurs (documenté). Rien quand NUXT_ANALYTICS_ENABLED=off.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return
  const analytics = useAnalytics()
  if (!analytics) return
  const flush = () => flushAnalytics().catch((error: unknown) => log.warn('stats.flush.failed', {}, error))
  refreshAnalyticsPreferences().catch(() => {})
  void analytics.geoip.refresh()
  const timer = setInterval(() => void flush(), ANALYTICS_FLUSH_MS)
  timer.unref()
  nitroApp.hooks.hook('close', async () => {
    clearInterval(timer)
    await flush()
  })
})
