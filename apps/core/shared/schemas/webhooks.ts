import { z } from 'zod'
import {
  WEBHOOK_ALL_EVENTS,
  WEBHOOK_DESCRIPTION_MAX_LENGTH,
  WEBHOOK_SUBSCRIBABLE_TYPES,
  WEBHOOK_URL_MAX_LENGTH,
} from '../utils/webhooks'

/**
 * Saisie des destinations de webhooks (administration). La forme de l'URL est contrôlée ici ; la garde réseau
 * (adresses interdites, http:// vers les réseaux autorisés) l'est par le serveur, qui connaît les réglages de
 * l'exploitant (server/lib/webhooks/network.ts).
 */

const urlField = z.string('validation.required').trim().min(1, 'validation.required').max(WEBHOOK_URL_MAX_LENGTH, 'validation.tooLong')

const descriptionField = z
  .string()
  .trim()
  .max(WEBHOOK_DESCRIPTION_MAX_LENGTH, 'validation.tooLong')
  .transform(value => value || null)
  .nullable()

/** Abonnements : « * » (tous, y compris les types à venir) ou au moins un type du catalogue. */
const eventsField = z.union([
  z.literal(WEBHOOK_ALL_EVENTS),
  z.array(z.enum(WEBHOOK_SUBSCRIBABLE_TYPES as [string, ...string[]])).min(1, 'webhooks.validation.events'),
])

export const createWebhookSchema = z.object({
  url: urlField,
  description: descriptionField.optional(),
  events: eventsField,
})
export type CreateWebhookInput = z.infer<typeof createWebhookSchema>

export const updateWebhookSchema = z.object({
  url: urlField.optional(),
  description: descriptionField.optional(),
  events: eventsField.optional(),
  /** false = mise en pause ; true = reprise (efface une désactivation automatique). */
  enabled: z.boolean().optional(),
})
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>

export const WEBHOOK_DELIVERY_FILTERS = ['all', 'failed', 'queued'] as const
export type WebhookDeliveryFilter = (typeof WEBHOOK_DELIVERY_FILTERS)[number]

export const webhookDeliveriesQuerySchema = z.object({
  filter: z.enum(WEBHOOK_DELIVERY_FILTERS).default('all'),
  cursor: z.string().max(64).optional(),
})
