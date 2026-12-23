import {
  ANALYTICS_DEFAULT_RETENTION_DAYS,
  ANALYTICS_MAX_RETENTION_DAYS,
  ANALYTICS_MIN_RETENTION_DAYS,
} from '#shared/utils/analytics'
import { switchValue } from '../webhooks/settings'
import { isValidTimeZone } from './calendar'
import { log, type LogFunction } from '../log'

/**
 * Réglages des statistiques (architecture-analytics § 6.6, AN20) : variables NUXT_ANALYTICS_* (runtimeConfig.analytics),
 * lues une fois par processus, et réglages de l'administration (Setting `analytics`), relus à chaque vidage. Les
 * variables l'emportent. Mode démo : compteurs actifs (AN22), réglages refusés par la démo (guarded-routes.ts).
 */

export interface AnalyticsSettings {
  enabled: boolean
  retentionDays: number
  timeZone: string
  /** Base GeoIP locale (MMDB) ; vide = pays non comptés (AN21). */
  geoipDb: string
}

export function resolveAnalyticsSettings(config: { enabled?: unknown, retentionDays?: unknown, timezone?: unknown, geoipDb?: unknown } | undefined, warn: LogFunction = () => {}): AnalyticsSettings {
  const retention = Number(config?.retentionDays)
  const retentionDays = Number.isInteger(retention) && retention >= ANALYTICS_MIN_RETENTION_DAYS && retention <= ANALYTICS_MAX_RETENTION_DAYS
    ? retention
    : ANALYTICS_DEFAULT_RETENTION_DAYS
  if (config?.retentionDays !== undefined && config.retentionDays !== '' && retentionDays !== retention) {
    warn('config.integer.invalid', { name: 'NUXT_ANALYTICS_RETENTION_DAYS', value: String(config.retentionDays), min: ANALYTICS_MIN_RETENTION_DAYS, max: ANALYTICS_MAX_RETENTION_DAYS, fallback: ANALYTICS_DEFAULT_RETENTION_DAYS })
  }
  const zone = String(config?.timezone ?? '').trim() || 'UTC'
  const timeZone = isValidTimeZone(zone) ? zone : 'UTC'
  if (timeZone !== zone) warn('config.timezone.unknown', { name: 'NUXT_ANALYTICS_TIMEZONE', value: zone })
  return { enabled: switchValue(config?.enabled, true), retentionDays, timeZone, geoipDb: String(config?.geoipDb ?? '').trim() }
}

let cached: AnalyticsSettings | undefined

export function useAnalyticsSettings(): AnalyticsSettings {
  cached ??= resolveAnalyticsSettings(
    useRuntimeConfig().analytics as Record<string, unknown> | undefined,
    log.warn,
  )
  return cached
}

// ─── Réglages de l'administration (Setting « analytics ») ─────────────────────

export const ANALYTICS_SETTING_KEY = 'analytics'

export interface AnalyticsPreferences {
  /** Sites d'affichage (domaine de l'en-tête Referer, § 5.2). */
  referrers: boolean
  /** Signal des composants accepté (§ 7, AN-3) ; chaque projet peut aussi le refuser (`Project.componentSignal`). */
  componentSignal: boolean
}

export const DEFAULT_ANALYTICS_PREFERENCES: AnalyticsPreferences = { referrers: true, componentSignal: true }

export const ANALYTICS_PREFERENCE_KEYS = ['referrers', 'componentSignal'] as const satisfies readonly (keyof AnalyticsPreferences)[]

export function parseAnalyticsPreferences(value: unknown): AnalyticsPreferences {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const read = (key: keyof AnalyticsPreferences) => typeof record[key] === 'boolean' ? record[key] : DEFAULT_ANALYTICS_PREFERENCES[key]
  return { referrers: read('referrers'), componentSignal: read('componentSignal') }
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
