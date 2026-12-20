import { WEBHOOK_DEFAULT_RETENTION_DAYS } from '#shared/utils/webhooks'
import type { TrustedProxies } from '../http/client-ip'
import { allowedNetworks } from './network'

/**
 * Réglages des webhooks (runtimeConfig.webhooks, variables NUXT_WEBHOOKS_*), lus une fois par processus. Mode démo :
 * webhooks coupés quel que soit le réglage (WH20), comme l'envoi d'e-mails, sinon la démo publique servirait à sonder
 * des réseaux.
 */

export interface WebhookSettings {
  /** Événements écrits et destinations appelées. */
  enabled: boolean
  /** Ce processus livre les messages. */
  dispatch: boolean
  /** Réseaux internes ouverts par l'exploitant (null = aucun). */
  allowed: TrustedProxies | null
  retentionDays: number
  /** Cause d'une coupure, pour l'interface et le diagnostic. */
  disabledBy: 'setting' | 'demo' | null
}

/** on / off, et les écritures que destr transforme en booléen ou nombre. Absent : `fallback`. */
export function switchValue(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback
  const text = String(value).trim().toLowerCase()
  if (['off', 'false', '0', 'no'].includes(text)) return false
  if (['on', 'true', '1', 'yes'].includes(text)) return true
  return fallback
}

export function resolveWebhookSettings(config: { enabled?: unknown, dispatch?: unknown, allowedNetworks?: unknown, retentionDays?: unknown } | undefined, demo: boolean, warn: (message: string) => void = () => {}): WebhookSettings {
  const configured = switchValue(config?.enabled, true)
  const retention = Number(config?.retentionDays)
  return {
    enabled: configured && !demo,
    dispatch: switchValue(config?.dispatch, true),
    allowed: allowedNetworks(config?.allowedNetworks, warn),
    retentionDays: Number.isFinite(retention) && retention >= 1 ? Math.floor(retention) : WEBHOOK_DEFAULT_RETENTION_DAYS,
    disabledBy: demo ? 'demo' : configured ? null : 'setting',
  }
}

let cached: WebhookSettings | undefined

export function useWebhookSettings(): WebhookSettings {
  cached ??= resolveWebhookSettings(
    useRuntimeConfig().webhooks as Record<string, unknown> | undefined,
    useDemo().enabled,
    message => console.warn(`[surge-media] NUXT_WEBHOOKS_ALLOWED_NETWORKS : ${message}`),
  )
  return cached
}

/** Clé de chiffrement des secrets stockés en base (NUXT_MFA_ENCRYPTION_KEY). */
export function secretKeyMaterial(): string | undefined {
  const key = String(useRuntimeConfig().mfa?.encryptionKey ?? '').trim()
  return key || undefined
}
