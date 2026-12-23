import { readAlertSubscription } from '../../../lib/alerts/subscription'

/** GET /api/admin/account/ops-alerts — abonnement du compte connecté aux alertes d'exploitation (`settings:manage`). */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'settings:manage')
  return readAlertSubscription(user.id)
})
