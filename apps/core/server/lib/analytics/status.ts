import { lastAnalyticsMaintenance, type MaintenanceReport } from './maintenance'
import type { GeoipStatus } from './geoip'
import { analyticsFlushStatus, useAnalytics } from './service'
import { readAnalyticsPreferences, useAnalyticsSettings, type AnalyticsPreferences } from './settings'

export interface AnalyticsStatus {
  /** Variables (lecture seule à l'écran). */
  enabled: boolean
  retentionDays: number
  timeZone: string
  /** Base GeoIP de ce processus (pays). */
  geoip: GeoipStatus
  /** Réglages de l'administration. */
  preferences: AnalyticsPreferences
  /** Lignes par table, plus ancien jour ou mois conservé (`AAAAMMJJ` ou `AAAAMM`). */
  rows: { spaceUsage: number, mediaUsage: number, usageBreakdown: number, apiUsage: number }
  oldestMonth: number | null
  oldestDay: number | null
  /** Ce processus : dernier vidage et dernière maintenance (ms). */
  lastFlushAt: number | null
  lastMaintenance: MaintenanceReport | null
}

/** État des statistiques : Réglages › Statistiques et `surge-media diagnose` (nombres seulement). */
export async function describeAnalytics(): Promise<AnalyticsStatus> {
  const settings = useAnalyticsSettings()
  const prisma = await usePrisma()
  const [spaceUsage, mediaUsage, usageBreakdown, apiUsage, oldestMonth, oldestDay, preferences] = await Promise.all([
    prisma.spaceUsage.count(),
    prisma.mediaUsage.count(),
    prisma.usageBreakdown.count(),
    prisma.apiUsage.count(),
    prisma.spaceUsage.findFirst({ where: { bucket: 'month' }, orderBy: { period: 'asc' }, select: { period: true } }),
    prisma.spaceUsage.findFirst({ where: { bucket: 'day' }, orderBy: { period: 'asc' }, select: { period: true } }),
    readAnalyticsPreferences(),
  ])
  return {
    enabled: settings.enabled,
    retentionDays: settings.retentionDays,
    timeZone: settings.timeZone,
    geoip: useAnalytics()?.geoip.status() ?? { state: 'off', type: null, builtAt: null },
    preferences,
    rows: { spaceUsage, mediaUsage, usageBreakdown, apiUsage },
    oldestMonth: oldestMonth?.period ?? null,
    oldestDay: oldestDay?.period ?? null,
    lastFlushAt: analyticsFlushStatus().at,
    lastMaintenance: lastAnalyticsMaintenance(),
  }
}
