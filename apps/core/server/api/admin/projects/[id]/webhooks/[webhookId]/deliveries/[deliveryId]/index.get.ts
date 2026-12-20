import { findWebhook, getWebhookDelivery } from '../../../../../../../../lib/webhooks/endpoints'

/** GET …/webhooks/:webhookId/deliveries/:deliveryId — détail d'une livraison et corps envoyé ({ delivery }). 404. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  return { delivery: await getWebhookDelivery(endpoint, getRouterParam(event, 'deliveryId') ?? '') }
})
