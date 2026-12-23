import type { EmailLocale } from '#shared/utils/users'
import { mailEnabled } from '../mail/transport'

/** Abonnement d'un administrateur aux alertes par e-mail (« Mon compte »), dans la langue choisie à l'abonnement. */

export interface OpsAlertSubscriptionState {
  /** Envoi d'e-mails configuré. */
  available: boolean
  enabled: boolean
  locale: EmailLocale | null
}

export async function readAlertSubscription(userId: string): Promise<OpsAlertSubscriptionState> {
  const prisma = await usePrisma()
  const row = await prisma.opsAlertSubscription.findUnique({ where: { userId }, select: { locale: true } })
  return { available: mailEnabled(), enabled: row !== null, locale: row ? (row.locale === 'en' ? 'en' : 'fr') : null }
}

/** Abonne, change la langue, ou désabonne. */
export async function writeAlertSubscription(userId: string, input: { enabled: boolean, locale: EmailLocale }): Promise<void> {
  const prisma = await usePrisma()
  if (!input.enabled) {
    await prisma.opsAlertSubscription.deleteMany({ where: { userId } })
    return
  }
  await prisma.opsAlertSubscription.upsert({
    where: { userId },
    create: { userId, locale: input.locale },
    update: { locale: input.locale },
  })
}
