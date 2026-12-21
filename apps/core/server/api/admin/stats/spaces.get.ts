import { listStatsSpaces } from '../../../lib/analytics/read'
import { useAnalyticsSettings } from '../../../lib/analytics/settings'

/**
 * GET /api/admin/stats/spaces — espaces dont le compte lit les statistiques (`media:read`, projets archivés
 * compris), activation (NUXT_ANALYTICS_ENABLED) et fuseau : barre latérale, sélecteur de la page Statistiques.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const { enabled, timeZone } = useAnalyticsSettings()
  return { enabled, timeZone, ...await listStatsSpaces(user) }
})
