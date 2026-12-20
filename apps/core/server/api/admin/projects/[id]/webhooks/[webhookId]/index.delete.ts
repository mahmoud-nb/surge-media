import { deleteWebhook, findWebhook } from '../../../../../../lib/webhooks/endpoints'

/** DELETE /api/admin/projects/:id/webhooks/:webhookId — supprime la destination et son historique. 204 · 404. */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  await deleteWebhook(endpoint)
  await recordAudit(event, { action: 'webhook.deleted', projectId: access.project!.id, targetType: 'webhook', targetId: endpoint.id, data: { label: endpoint.url } })
  setResponseStatus(event, 204)
  return null
})
