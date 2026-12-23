import { CREDENTIAL_EXPIRING_DAYS, readOpsAlertData } from '#shared/utils/ops-alerts'
import type { EmailLocale } from '#shared/utils/users'
import type { PrismaClient } from '../../generated/prisma/client'
import { log, withoutStack } from '../log'
import { type CredentialExpiringItem, credentialExpiringMail } from '../mail/credential-expiring'
import { mailEnabled, sendMail } from '../mail/transport'
import { withTrace } from '../tracing'
import { siteOrigin } from './channels'
import { type AlertRow, claimNotice, openAlert, readDueNotices, settleNotice } from './store'

/**
 * Clés secrètes et jetons personnels bientôt échus (`credentials.expiring`), une fois par heure : un e-mail aux
 * propriétaires du projet ou au titulaire du jeton à 7 jours de l'échéance, un second la veille. Un seul message par
 * personne pour tous ses identifiants. Écartés : une clé déjà remplacée (elle expire comme prévu) et un identifiant créé
 * pour une semaine ou moins, dont l'auteur connaît l'échéance. Renouvelé, révoqué ou échu : l'alerte se ferme sans bruit.
 */

const CODE = 'credentials.expiring'
const WINDOW_MS = CREDENTIAL_EXPIRING_DAYS * 86_400_000
const MAX_CREDENTIALS = 500

const alertKey = (id: string) => `${CODE}:${id}`

async function readExpiring(prisma: PrismaClient, now: Date) {
  const rows = await prisma.accessToken.findMany({
    where: {
      type: { in: ['SECRET', 'PERSONAL'] },
      revokedAt: null,
      replacedById: null,
      expiresAt: { gt: now, lte: new Date(now.getTime() + WINDOW_MS) },
    },
    select: {
      id: true,
      type: true,
      name: true,
      environment: true,
      createdAt: true,
      expiresAt: true,
      user: { select: { id: true, email: true, locale: true, isActive: true } },
      project: {
        select: {
          id: true,
          name: true,
          archivedAt: true,
          members: { where: { role: 'OWNER', user: { isActive: true } }, select: { user: { select: { id: true, email: true, locale: true } } } },
        },
      },
    },
    orderBy: { expiresAt: 'asc' },
    take: MAX_CREDENTIALS,
  })
  return rows.filter(row => !row.project?.archivedAt && row.expiresAt!.getTime() - row.createdAt.getTime() > WINDOW_MS)
}

type Expiring = Awaited<ReturnType<typeof readExpiring>>[number]

function recipients(credential: Expiring): { id: string, email: string, locale: string }[] {
  if (credential.type === 'PERSONAL') return credential.user?.isActive ? [credential.user] : []
  return credential.project?.members.map(member => member.user) ?? []
}

/** Un passage ; renvoie le nombre d'e-mails partis. */
export async function notifyExpiringCredentials(prisma: PrismaClient, now = new Date()): Promise<number> {
  if (!mailEnabled()) return 0
  const expiring = new Map((await readExpiring(prisma, now)).map(row => [row.id, row]))
  const open = await prisma.opsAlert.findMany({ where: { code: CODE, resolvedAt: null }, select: { id: true, openKey: true } })
  const known = new Set(open.map(row => row.openKey))
  const over = open.filter(row => !expiring.has(row.openKey?.slice(CODE.length + 1) ?? '')).map(row => row.id)
  // `closedAt` : aucun message de résolution.
  if (over.length > 0) await prisma.opsAlert.updateMany({ where: { id: { in: over }, resolvedAt: null }, data: { resolvedAt: now, closedAt: now, openKey: null } })
  for (const { id, type, expiresAt } of expiring.values()) {
    if (known.has(alertKey(id))) continue
    const row = await openAlert(prisma, { code: CODE, key: alertKey(id), data: { credentialId: id, type: type === 'PERSONAL' ? 'personal' : 'secret', expiresAt: expiresAt!.toISOString() } }, now)
    if (row) log.info('ops.alert.opened', { alert: CODE, alertId: row.id, credentialId: id })
  }

  // Réclamés un par un, regroupés ensuite par destinataire.
  const claimed: { row: AlertRow, credential: Expiring }[] = []
  const messages = new Map<string, { email: string, locale: EmailLocale, items: { alertId: string, item: CredentialExpiringItem }[] }>()
  for (const { row, notice } of await readDueNotices(prisma, now)) {
    if (notice.code !== CODE) continue
    const credential = expiring.get(String(readOpsAlertData(row.data).credentialId ?? ''))
    const people = credential ? recipients(credential) : []
    if (!credential || people.length === 0 || !await claimNotice(prisma, row, notice.kind, now)) continue
    claimed.push({ row, credential })
    const item: CredentialExpiringItem = {
      type: credential.type === 'PERSONAL' ? 'personal' : 'secret',
      name: credential.name,
      project: credential.project ? { id: credential.project.id, name: credential.project.name } : null,
      expiresAt: credential.expiresAt!,
    }
    for (const person of people) {
      const message = messages.get(person.id) ?? { email: person.email, locale: person.locale === 'en' ? 'en' : 'fr', items: [] }
      message.items.push({ alertId: row.id, item })
      messages.set(person.id, message)
    }
  }

  const delivered = new Set<string>()
  let sent = 0
  const site = siteOrigin()
  for (const [userId, { email, locale, items }] of messages) {
    try {
      await withTrace('ops.mail.send', {}, () => sendMail(undefined, credentialExpiringMail({ locale, to: email, site, items: items.map(({ item }) => item) })))
      for (const { alertId } of items) delivered.add(alertId)
      sent++
    }
    catch (error) {
      log.error('mail.credential_expiring.failed', { userId }, withoutStack(error))
    }
  }
  for (const { row } of claimed) await settleNotice(prisma, row, 'opened', delivered.has(row.id), now)
  return sent
}
