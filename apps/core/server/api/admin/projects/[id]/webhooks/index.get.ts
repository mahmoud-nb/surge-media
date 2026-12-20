import { listWebhooks, webhookService } from '../../../../../lib/webhooks/endpoints'

/** GET /api/admin/projects/:id/webhooks — destinations du projet (portée project:credentials) et état du service. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  return { webhooks: await listWebhooks(access.project!.id), service: webhookService() }
})
