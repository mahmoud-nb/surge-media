import type { WebhookSubscribableType } from '#shared/utils/webhooks'

/**
 * Libellés traduits des écrans des webhooks (.claude/architecture-webhooks.md § 11) : types d'événements groupés,
 * état d'une destination, statut et erreur d'une livraison, message d'une erreur d'API.
 */

/** Groupes de cases du formulaire (étude § 11 : envois et modifications, corbeille et suppression, traitement vidéo). */
export const WEBHOOK_EVENT_GROUPS: readonly { key: 'changes' | 'trash' | 'processing', types: readonly WebhookSubscribableType[] }[] = [
  { key: 'changes', types: ['media.created', 'media.updated'] },
  { key: 'trash', types: ['media.trashed', 'media.restored', 'media.deleted'] },
  { key: 'processing', types: ['media.processing.completed', 'media.processing.failed'] },
]

/** État affiché d'une destination : active, mise en pause à la main, ou désactivée par le serveur. */
export type WebhookState = 'active' | 'paused' | 'disabled'

export function webhookState(webhook: { enabled: boolean, disabledReason: string | null }): WebhookState {
  if (webhook.enabled) return 'active'
  return webhook.disabledReason ? 'disabled' : 'paused'
}

/** Clé i18n d'un type d'événement (`media.processing.completed` → `mediaProcessingCompleted`). */
export function webhookEventKey(type: string): string {
  return type.replace(/\.(\w)/g, (_, letter: string) => letter.toUpperCase())
}

export function useWebhookLabels() {
  const { t } = useI18n()
  const { errorFallback } = useDemoErrors()

  const eventLabel = (type: string) => t(`webhooks.events.${webhookEventKey(type)}.label`)
  const eventDescription = (type: string) => t(`webhooks.events.${webhookEventKey(type)}.description`)

  /** Liste lisible des abonnements (« Tous les événements » pour `*`). */
  function eventsSummary(events: readonly string[] | '*'): string {
    if (events === '*') return t('webhooks.allEvents')
    return events.map(eventLabel).join(', ')
  }

  const stateLabel = (state: WebhookState) => t(`webhooks.states.${state}`)
  const stateVariant = (state: WebhookState) => (state === 'active' ? 'success' : state === 'paused' ? 'neutral' : 'danger') as 'success' | 'neutral' | 'danger'
  const reasonLabel = (reason: string) => t(`webhooks.disabledReasons.${reason}`)

  const deliveryStatusLabel = (status: string) => t(`webhooks.deliveryStatuses.${status}`)
  function deliveryStatusVariant(status: string): 'success' | 'warning' | 'danger' | 'neutral' | 'primary' {
    if (status === 'SUCCEEDED') return 'success'
    if (status === 'FAILED') return 'danger'
    if (status === 'RUNNING') return 'primary'
    if (status === 'QUEUED') return 'warning'
    return 'neutral'
  }
  const deliveryErrorLabel = (error: string) => t(`webhooks.deliveryErrors.${error}`)

  /** Message traduit d'une erreur d'API des webhooks (codes connus), sinon générique. */
  function webhookErrorMessage(error: unknown): string {
    const { code } = apiError(error)
    if (code && (WEBHOOK_ERROR_CODES as readonly string[]).includes(code)) return t(`webhooks.errors.${code}`)
    return errorFallback(error)
  }

  return {
    eventLabel,
    eventDescription,
    eventsSummary,
    stateLabel,
    stateVariant,
    reasonLabel,
    deliveryStatusLabel,
    deliveryStatusVariant,
    deliveryErrorLabel,
    webhookErrorMessage,
  }
}
