import type { WebhookDisabledReason } from '#shared/utils/webhooks'
import { EMAIL_LOCALES, type EmailLocale } from '#shared/utils/users'
import { mailEnabled, sendMail } from '../mail/transport'
import { webhookDisabledMail } from '../mail/webhook-disabled'
import { log, withoutStack } from '../log'

/**
 * Après une désactivation automatique (.claude/architecture-webhooks.md § 7.4) : entrée du journal d'audit (auteur
 * système) et e-mail aux propriétaires actifs du projet et au créateur du webhook, si le SMTP est configuré. Le point
 * d'attention du tableau de bord se lit en base (`disabledReason`). Ne lève jamais : la désactivation est déjà faite.
 */
export async function onWebhookDisabled(endpointId: string, reason: WebhookDisabledReason, at: Date): Promise<void> {
  try {
    const prisma = await usePrisma()
    const endpoint = await prisma.webhookEndpoint.findUnique({
      where: { id: endpointId },
      select: { id: true, url: true, projectId: true, createdById: true, project: { select: { name: true } } },
    })
    if (!endpoint) return
    await recordSystemAudit({ action: 'webhook.disabled', projectId: endpoint.projectId, targetType: 'webhook', targetId: endpoint.id, data: { label: endpoint.url, reason } })
    if (!mailEnabled()) return

    const recipients = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [
          { projectMemberships: { some: { projectId: endpoint.projectId, role: 'OWNER' } } },
          ...(endpoint.createdById ? [{ id: endpoint.createdById }] : []),
        ],
      },
      select: { id: true, email: true, locale: true },
    })
    const site = String(useRuntimeConfig().siteUrl || '').replace(/\/+$/, '')
    const link = site ? `${site}/admin/projects/${endpoint.projectId}/webhooks/${endpoint.id}` : undefined
    for (const user of recipients) {
      const locale: EmailLocale = (EMAIL_LOCALES as readonly string[]).includes(user.locale) ? user.locale as EmailLocale : 'fr'
      try {
        await sendMail(undefined, webhookDisabledMail({ locale, to: user.email, reason, url: endpoint.url, project: endpoint.project.name, date: at, site, link }))
      }
      catch (error) {
        log.error('mail.webhook_disabled.failed', { userId: user.id, endpointId }, withoutStack(error))
      }
    }
  }
  catch (error) {
    log.error('webhook.disabled.failed', { endpointId }, error)
  }
}
