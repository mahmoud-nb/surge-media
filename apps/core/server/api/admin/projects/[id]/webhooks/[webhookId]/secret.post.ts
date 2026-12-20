import { findWebhook, rotateWebhookSecret } from '../../../../../../lib/webhooks/endpoints'

/**
 * POST /api/admin/projects/:id/webhooks/:webhookId/secret — nouveau secret, montré une seule fois ; l'ancien reste
 * valable 24 h (deux signatures par message). { webhook, secret } · 404 · 409 WEBHOOK_ENCRYPTION_KEY_MISSING.
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  const { webhook, secret } = await rotateWebhookSecret(endpoint)
  await recordAudit(event, { action: 'webhook.secret_rotated', projectId: access.project!.id, targetType: 'webhook', targetId: endpoint.id, data: { label: endpoint.url } })
  return { webhook, secret }
})
