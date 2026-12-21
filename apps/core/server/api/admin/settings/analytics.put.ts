import { analyticsPreferencesSchema } from '#shared/schemas/analytics'
import { refreshAnalyticsPreferences } from '../../../lib/analytics/service'
import { readAnalyticsPreferences, writeAnalyticsPreferences } from '../../../lib/analytics/settings'
import { describeAnalytics } from '../../../lib/analytics/status'

/**
 * PUT /api/admin/settings/analytics — { referrers } : réglages des statistiques (`settings:manage`). Appliqués tout de
 * suite par ce processus, en une minute au plus par les autres (relus à chaque vidage). Journalisé
 * (`settings.analytics_updated`, `changes`). Refusée en démo.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  const preferences = await readValidatedBody(event, body => analyticsPreferencesSchema.parse(body))
  const previous = await readAnalyticsPreferences()
  if (previous.referrers !== preferences.referrers) {
    await writeAnalyticsPreferences(preferences)
    await refreshAnalyticsPreferences(preferences)
    await recordAudit(event, { action: 'settings.analytics_updated', data: { changes: { referrers: { from: previous.referrers, to: preferences.referrers } } } })
  }
  return describeAnalytics()
})
