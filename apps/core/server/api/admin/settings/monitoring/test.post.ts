import { opsAlertTestSchema } from '#shared/schemas/ops-alerts'
import { sendAlertTest } from '../../../../lib/alerts/channels'

/**
 * POST /api/admin/settings/monitoring/test — { locale } : envoie un message d'essai (`settings:manage`, mode sudo), par
 * e-mail au compte connecté et au webhook d'exploitation. 200 { mail, webhook } même si un envoi échoue : la réponse dit
 * lequel. 403 REAUTH_REQUIRED.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'settings:manage')
  await requireRecentPassword(event)
  const { locale } = await readValidatedBody(event, body => opsAlertTestSchema.parse(body))
  return sendAlertTest({ userId: user.id, email: user.email, locale })
})
