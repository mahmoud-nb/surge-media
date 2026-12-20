import { createWebhookSchema } from '#shared/schemas/webhooks'
import { createWebhook } from '../../../../../lib/webhooks/endpoints'

/**
 * POST /api/admin/projects/:id/webhooks — { url, description?, events } (portée project:credentials). 201 { webhook,
 * secret } : le secret `whsec_…` n'est montré qu'ici, d'où le mot de passe récent exigé (403 REAUTH_REQUIRED). 409 WEBHOOKS_DISABLED / WEBHOOK_LIMIT_REACHED /
 * WEBHOOK_ENCRYPTION_KEY_MISSING · 422 WEBHOOK_URL_INVALID / WEBHOOK_URL_INSECURE / WEBHOOK_URL_FORBIDDEN.
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const input = await readValidatedBody(event, body => createWebhookSchema.parse(body))
  const user = await requireRecentPassword(event)
  const { webhook, secret } = await createWebhook(access.project!.id, input, user.id)
  await recordAudit(event, { action: 'webhook.created', projectId: access.project!.id, targetType: 'webhook', targetId: webhook.id, data: { label: webhook.url, events: webhook.events } })
  setResponseStatus(event, 201)
  return { webhook, secret }
})
