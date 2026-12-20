import { findWebhook, sendWebhookTest } from '../../../../../../lib/webhooks/endpoints'

/**
 * POST /api/admin/projects/:id/webhooks/:webhookId/test — envoie l'événement `webhook.test` pendant la requête (un
 * seul essai, 15 s au plus) et renvoie le résultat { result: { deliveryId, ok, status, durationMs, error, response } }.
 * 404 · 409 WEBHOOKS_DISABLED.
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const endpoint = await findWebhook(access.project!.id, getRouterParam(event, 'webhookId') ?? '')
  return { result: await sendWebhookTest(endpoint, requestActor(event)) }
})
