import {
  ANALYTICS_DEFAULT_RETENTION_DAYS,
  ANALYTICS_MAX_RETENTION_DAYS,
  ANALYTICS_MIN_RETENTION_DAYS,
} from '#shared/utils/analytics'
import { switchValue } from '../webhooks/settings'
import { isValidTimeZone } from './calendar'

/**
 * Réglages des statistiques (architecture-analytics § 6.6, AN20) : variables NUXT_ANALYTICS_* (runtimeConfig.analytics),
 * lues une fois par processus, et réglages de l'administration (Setting `analytics`), relus à chaque vidage. Les
 * variables l'emportent. Mode démo : compteurs actifs (AN22), réglages refusés par la démo (guarded-routes.ts).
 */

export interface AnalyticsSettings {
  enabled: boolean
  retentionDays: number
  timeZone: string
}

export function resolveAnalyticsSettings(config: { enabled?: unknown, retentionDays?: unknown, timezone?: unknown } | undefined, warn: (message: string) => void = () => {}): AnalyticsSettings {
  const retention = Number(config?.retentionDays)
  const retentionDays = Number.isInteger(retention) && retention >= ANALYTICS_MIN_RETENTION_DAYS && retention <= ANALYTICS_MAX_RETENTION_DAYS
    ? retention
    : ANALYTICS_DEFAULT_RETENTION_DAYS
  if (config?.retentionDays !== undefined && config.retentionDays !== '' && retentionDays !== retention) {
    warn(`NUXT_ANALYTICS_RETENTION_DAYS : ${String(config.retentionDays)} ignoré (${ANALYTICS_MIN_RETENTION_DAYS} à ${ANALYTICS_MAX_RETENTION_DAYS}), ${ANALYTICS_DEFAULT_RETENTION_DAYS} retenu.`)
  }
  const zone = String(config?.timezone ?? '').trim() || 'UTC'
  const timeZone = isValidTimeZone(zone) ? zone : 'UTC'
  if (timeZone !== zone) warn(`NUXT_ANALYTICS_TIMEZONE : fuseau « ${zone} » inconnu, UTC retenu.`)
  return { enabled: switchValue(config?.enabled, true), retentionDays, timeZone }
}

let cached: AnalyticsSettings | undefined

export function useAnalyticsSettings(): AnalyticsSettings {
  cached ??= resolveAnalyticsSettings(
    useRuntimeConfig().analytics as Record<string, unknown> | undefined,
    message => console.warn(`[surge-media] ${message}`),
  )
  return cached
}

// ─── Réglages de l'administration (Setting « analytics ») ─────────────────────

export const ANALYTICS_SETTING_KEY = 'analytics'

export interface AnalyticsPreferences {
  /** Sites d'affichage (domaine de l'en-tête Referer, § 5.2). */
  referrers: boolean
}

export const DEFAULT_ANALYTICS_PREFERENCES: AnalyticsPreferences = { referrers: true }

export function parseAnalyticsPreferences(value: unknown): AnalyticsPreferences {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { referrers: typeof record.referrers === 'boolean' ? record.referrers : DEFAULT_ANALYTICS_PREFERENCES.referrers }
}

export async function readAnalyticsPreferences(): Promise<AnalyticsPreferences> {
  const prisma = await usePrisma()
  const row = await prisma.setting.findUnique({ where: { key: ANALYTICS_SETTING_KEY } })
  return parseAnalyticsPreferences(row?.value)
}

export async function writeAnalyticsPreferences(preferences: AnalyticsPreferences): Promise<void> {
  const prisma = await usePrisma()
  const value = { ...preferences }
  await prisma.setting.upsert({ where: { key: ANALYTICS_SETTING_KEY }, create: { key: ANALYTICS_SETTING_KEY, value }, update: { value } })
}
