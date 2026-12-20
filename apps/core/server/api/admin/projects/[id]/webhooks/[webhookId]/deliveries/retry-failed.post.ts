import { findWebhook, retryFailedWebhookDeliveries } from '../../../../../../../lib/webhooks/endpoints'

/** POST …/webhooks/:webhookId/deliveries/retry-failed — renvoie les échecs des 7 derniers jours. { count } · 404 · 409. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  return { count: await retryFailedWebhookDeliveries(endpoint) }
})
