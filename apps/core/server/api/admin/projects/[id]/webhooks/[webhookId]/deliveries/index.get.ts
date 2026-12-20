import { webhookDeliveriesQuerySchema } from '#shared/schemas/webhooks'
import { findWebhook, listWebhookDeliveries } from '../../../../../../../lib/webhooks/endpoints'

/**
 * GET /api/admin/projects/:id/webhooks/:webhookId/deliveries?filter=all|failed|queued&cursor= — historique, du plus
 * récent au plus ancien, 50 par page ({ deliveries, nextCursor }). 404.
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  const query = await getValidatedQuery(event, value => webhookDeliveriesQuerySchema.parse(value))
  return listWebhookDeliveries(endpoint, query.filter, query.cursor)
})
