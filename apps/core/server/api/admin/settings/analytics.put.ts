import { analyticsPreferencesSchema } from '#shared/schemas/analytics'
import { refreshAnalyticsPreferences } from '../../../lib/analytics/service'
import { ANALYTICS_PREFERENCE_KEYS, readAnalyticsPreferences, writeAnalyticsPreferences } from '../../../lib/analytics/settings'
import { describeAnalytics } from '../../../lib/analytics/status'

/**
 * PUT /api/admin/settings/analytics — { referrers, componentSignal? } : réglages des statistiques (`settings:manage`). Appliqués tout de
 * suite par ce processus, en une minute au plus par les autres (relus à chaque vidage). Journalisé
 * (`settings.analytics_updated`, `changes`). Refusée en démo.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  const input = await readValidatedBody(event, body => analyticsPreferencesSchema.parse(body))
  const previous = await readAnalyticsPreferences()
  const preferences = { ...previous, ...input, componentSignal: input.componentSignal ?? previous.componentSignal }
  const changes = Object.fromEntries(ANALYTICS_PREFERENCE_KEYS
    .filter(key => previous[key] !== preferences[key])
    .map(key => [key, { from: previous[key], to: preferences[key] }]))
  if (Object.keys(changes).length) {
    await writeAnalyticsPreferences(preferences)
    await refreshAnalyticsPreferences(preferences)
    await recordAudit(event, { action: 'settings.analytics_updated', data: { changes } })
  }
  return describeAnalytics()
})
