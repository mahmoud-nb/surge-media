import { randomUUID } from 'node:crypto'
import type { OpsEventType } from '#shared/utils/ops-alerts'
import { isOperationsAlertCode } from '#shared/utils/ops-alerts'
import { hasPermission, ROLES } from '#shared/utils/permissions'
import type { EmailLocale } from '#shared/utils/users'
import type { PrismaClient } from '../../generated/prisma/client'
import { log, withoutStack } from '../log'
import { type OpsAlertNotice, opsAlertMail, opsAlertTestMail, opsMessage, opsTestMessage } from '../mail/ops-alert'
import { mailEnabled, sendMail } from '../mail/transport'
import { SPAN_KIND, withTrace } from '../tracing'
import { sendWebhook, type WebhookAttemptResult } from '../webhooks/send'
import { signWebhook } from '../webhooks/signature'
import { useOpsWebhook } from './settings'
import type { Notice } from './store'

/**
 * Envoi des alertes d'exploitation (.claude/architecture-supervision.md § 5.3) : e-mail aux administrateurs abonnés, un
 * seul pour toutes les alertes du passage, et webhook signé, un message par alerte. Un envoi en échec est écrit dans le
 * journal ; il ne devient jamais une alerte.
 */

export interface AlertSubscriber {
  userId: string
  email: string
  locale: EmailLocale
}

export interface AlertChannels {
  mail: boolean
  webhook: boolean
}

/** Comptes qui peuvent encore administrer l'installation : un droit retiré arrête les messages. */
export async function readSubscribers(prisma: Pick<PrismaClient, 'opsAlertSubscription'>): Promise<AlertSubscriber[]> {
  const rows = await prisma.opsAlertSubscription.findMany({
    where: { user: { isActive: true, role: { in: ROLES.filter(role => hasPermission(role, 'settings:manage')) } } },
    select: { userId: true, locale: true, user: { select: { email: true } } },
    orderBy: { userId: 'asc' },
  })
  return rows.map(row => ({ userId: row.userId, email: row.user.email, locale: row.locale === 'en' ? 'en' : 'fr' }))
}

export function alertChannels(subscribers: readonly AlertSubscriber[]): AlertChannels {
  return { mail: subscribers.length > 0 && mailEnabled(), webhook: useOpsWebhook().target !== null }
}

/** Origine de l'installation, sans barre finale ; vide si inconnue. */
export function siteOrigin(): string {
  return String(useRuntimeConfig().siteUrl || '').replace(/\/+$/, '')
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

function opsEvent(notice: OpsAlertNotice, site: string): { id: string, type: OpsEventType, timestamp: Date, data: Record<string, unknown> } {
  const resolved = notice.kind === 'resolved'
  return {
    id: `ops_${notice.id}_${resolved ? 'resolved' : notice.rank === 0 ? 'opened' : `reminder_${notice.rank}`}`,
    type: resolved ? 'ops.alert.resolved' : 'ops.alert.opened',
    timestamp: resolved && notice.resolvedAt ? notice.resolvedAt : notice.openedAt,
    data: {
      alert: {
        id: notice.id,
        code: notice.code,
        openedAt: notice.openedAt.toISOString(),
        resolvedAt: notice.resolvedAt?.toISOString() ?? null,
        details: notice.data,
      },
      reminder: notice.kind === 'reminder',
      site: site || null,
      message: { en: opsMessage(notice, 'en'), fr: opsMessage(notice, 'fr') },
    },
  }
}

async function postEvent(event: { id: string, type: OpsEventType, timestamp: Date, data: Record<string, unknown> }): Promise<WebhookAttemptResult | null> {
  const { target } = useOpsWebhook()
  if (!target) return null
  const body = JSON.stringify({ type: event.type, timestamp: event.timestamp.toISOString(), data: event.data })
  const sentAt = Math.floor(Date.now() / 1000)
  return withTrace('ops.webhook.send', { 'surgemedia.webhook.type': event.type }, async (span) => {
    const result = await sendWebhook({
      url: target.url,
      body,
      headers: { 'webhook-id': event.id, 'webhook-timestamp': String(sentAt), 'webhook-signature': signWebhook(event.id, sentAt, body, [target.secret]) },
      // Adresse choisie par l'exploitant dans l'environnement : aucune restriction de réseau.
      policy: { allowed: () => true },
    })
    span?.set({ 'http.response.status_code': result.status ?? undefined, 'error.type': result.error ?? undefined })
    if (span && !result.ok) span.failed = true
    return result
  }, SPAN_KIND.client)
}

// ─── Envoi d'un passage ──────────────────────────────────────────────────────

/** Envoie les messages réclamés ; renvoie les alertes dont au moins un canal a accepté le message. */
export async function sendNotices(notices: readonly Notice[], subscribers: readonly AlertSubscriber[]): Promise<Set<string>> {
  const operations = notices.filter((notice): notice is OpsAlertNotice => isOperationsAlertCode(notice.code))
  const delivered = new Set<string>()
  if (operations.length === 0) return delivered
  const site = siteOrigin()

  await Promise.all([
    ...operations.map(async (notice) => {
      const result = await postEvent(opsEvent(notice, site))
      if (result?.ok) delivered.add(notice.id)
      else if (result) log.error('ops.webhook.failed', { alert: notice.code, status: result.status, reason: result.error ?? 'http_status' })
    }),
    ...(mailEnabled() ? subscribers : []).map(async ({ userId, email, locale }) => {
      try {
        await withTrace('ops.mail.send', {}, () => sendMail(undefined, opsAlertMail({ locale, to: email, site, notices: operations })))
        for (const notice of operations) delivered.add(notice.id)
      }
      catch (error) {
        log.error('mail.ops_alert.failed', { userId }, withoutStack(error))
      }
    }),
  ])
  return delivered
}

// ─── Message d'essai ─────────────────────────────────────────────────────────

export interface AlertTestResult {
  mail: { status: 'sent' | 'failed' | 'unavailable' }
  webhook: { status: 'sent' | 'failed' | 'unavailable', httpStatus: number | null, error: WebhookAttemptResult['error'] }
}

/** Réglages › Supervision : un e-mail au compte connecté et un message `ops.alert.test` au webhook. */
export async function sendAlertTest(recipient: AlertSubscriber): Promise<AlertTestResult> {
  const site = siteOrigin()
  const mail = async (): Promise<AlertTestResult['mail']> => {
    if (!mailEnabled()) return { status: 'unavailable' }
    try {
      await sendMail(undefined, opsAlertTestMail({ locale: recipient.locale, to: recipient.email, site }))
      return { status: 'sent' }
    }
    catch (error) {
      log.error('mail.ops_alert.failed', { userId: recipient.userId }, withoutStack(error))
      return { status: 'failed' }
    }
  }
  const webhook = async (): Promise<AlertTestResult['webhook']> => {
    const result = await postEvent({
      id: `ops_test_${randomUUID()}`,
      type: 'ops.alert.test',
      timestamp: new Date(),
      data: { site: site || null, message: { en: opsTestMessage('en'), fr: opsTestMessage('fr') } },
    })
    if (!result) return { status: 'unavailable', httpStatus: null, error: null }
    return { status: result.ok ? 'sent' : 'failed', httpStatus: result.status, error: result.error }
  }
  const [mailResult, webhookResult] = await Promise.all([mail(), webhook()])
  return { mail: mailResult, webhook: webhookResult }
}
