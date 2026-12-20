import { updateWebhookSchema } from '#shared/schemas/webhooks'
import { findWebhook, updateWebhook } from '../../../../../../lib/webhooks/endpoints'

/**
 * PATCH /api/admin/projects/:id/webhooks/:webhookId — { url?, description?, events?, enabled? } (portée
 * project:credentials). `enabled: false` met en pause (livraisons en attente annulées) ; `true` reprend et efface une
 * désactivation automatique. 404 · 409 WEBHOOKS_DISABLED (reprise) · 422 WEBHOOK_URL_*.
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  const input = await readValidatedBody(event, body => updateWebhookSchema.parse(body))
  const { webhook, changes } = await updateWebhook(endpoint, input)
  if (changes.length) {
    await recordAudit(event, { action: 'webhook.updated', projectId: access.project!.id, targetType: 'webhook', targetId: webhook.id, data: { label: webhook.url, changes, ...(changes.includes('enabled') ? { enabled: webhook.enabled } : {}) } })
  }
  return { webhook }
})
