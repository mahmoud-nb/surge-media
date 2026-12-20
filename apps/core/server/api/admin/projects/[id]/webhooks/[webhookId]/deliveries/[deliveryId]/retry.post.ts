import { findWebhook, retryWebhookDelivery } from '../../../../../../../../lib/webhooks/endpoints'

/** POST …/webhooks/:webhookId/deliveries/:deliveryId/retry — renvoi manuel. 202 · 404 · 409 WEBHOOK_DELIVERY_NOT_RETRYABLE. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  await retryWebhookDelivery(endpoint, getRouterParam(event, 'deliveryId') ?? '')
  setResponseStatus(event, 202)
  return null
})
