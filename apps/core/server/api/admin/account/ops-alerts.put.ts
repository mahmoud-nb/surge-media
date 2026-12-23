import { opsAlertSubscriptionSchema } from '#shared/schemas/ops-alerts'
import { readAlertSubscription, writeAlertSubscription } from '../../../lib/alerts/subscription'
import { mailEnabled } from '../../../lib/mail/transport'

/**
 * PUT /api/admin/account/ops-alerts — { enabled, locale } : abonne le compte connecté aux alertes d'exploitation
 * (`settings:manage`), change leur langue ou le désabonne. 409 MAIL_NOT_CONFIGURED si rien ne peut partir ; le
 * désabonnement est toujours possible.
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'settings:manage')
  const input = await readValidatedBody(event, body => opsAlertSubscriptionSchema.parse(body))
  if (input.enabled && !mailEnabled(event)) {
    throw createError({ statusCode: 409, statusMessage: 'Conflict', data: { code: 'MAIL_NOT_CONFIGURED' } })
  }
  await writeAlertSubscription(user.id, input)
  return readAlertSubscription(user.id)
})
