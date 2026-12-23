import { z } from 'zod'
import { EMAIL_LOCALES } from '../utils/users'

/** PUT /api/admin/account/ops-alerts : alertes d'exploitation par e-mail du compte connecté, et leur langue (SV-3). */
export const opsAlertSubscriptionSchema = z.object({
  enabled: z.boolean('validation.required'),
  locale: z.enum(EMAIL_LOCALES),
})

/** POST /api/admin/settings/monitoring/test : langue de l'e-mail d'essai. */
export const opsAlertTestSchema = z.object({ locale: z.enum(EMAIL_LOCALES).catch('fr') })
