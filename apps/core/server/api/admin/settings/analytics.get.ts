import { describeAnalytics } from '../../../lib/analytics/status'

/**
 * GET /api/admin/settings/analytics — Réglages › Statistiques (`settings:manage`) : variables (lecture seule),
 * réglages de l'administration, volume conservé, dernier vidage et dernière maintenance de ce processus.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  return describeAnalytics()
})
