import { findWebhook, webhookSummary } from '../../../../../../lib/webhooks/endpoints'

/** GET /api/admin/projects/:id/webhooks/:webhookId — une destination (portée project:credentials). 404. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  return { webhook: await webhookSummary(endpoint) }
})
