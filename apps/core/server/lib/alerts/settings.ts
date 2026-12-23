import { log } from '../log'
import { type OpsWebhookSettings, resolveOpsWebhook } from './webhook'

let cached: OpsWebhookSettings | undefined

/** Webhook d'exploitation de ce processus (runtimeConfig.alerts, NUXT_ALERTS_WEBHOOK_*), lu une fois. */
export function useOpsWebhook(): OpsWebhookSettings {
  cached ??= resolveOpsWebhook(useRuntimeConfig().alerts as Record<string, unknown> | undefined, useDemo().enabled, log.warn)
  return cached
}
