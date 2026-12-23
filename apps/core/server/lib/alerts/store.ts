import {
  isOperationsAlertCode,
  OPS_ALERT_RETENTION_MS,
  type OpsAlertCode,
  type OpsAlertData,
  readOpsAlertData,
  reminderAfterMs,
} from '#shared/utils/ops-alerts'
import type { OpsAlert, PrismaClient } from '../../generated/prisma/client'

/**
 * Alertes en base (.claude/architecture-supervision.md § 5.2, SV17), communes à toutes les instances. Chaque passage
 * d'un état à l'autre est une écriture conditionnelle : de plusieurs processus, un seul ouvre, ferme ou envoie.
 */

export type AlertStore = Pick<PrismaClient, 'opsAlert'>
export type AlertRow = Pick<OpsAlert, 'id' | 'code' | 'openKey' | 'data' | 'openedAt' | 'seenAt' | 'notifiedAt' | 'resolvedAt' | 'closedAt' | 'failures'>

/** Une alerte que plus personne ne constate depuis ce délai peut se fermer (les processus évaluent chaque minute). */
export const UNSEEN_MS = 90_000
/** Essais au plus pour un message, un par évaluation ; ensuite, rendez-vous au rappel. */
export const NOTICE_MAX_ATTEMPTS = 5
/** Une résolution qui n'a pas pu partir n'intéresse plus personne le lendemain. */
const CLOSING_NOTICE_MS = 24 * 3_600_000

export type NoticeKind = 'opened' | 'reminder' | 'resolved'

/** Message réclamé par ce processus, à envoyer. */
export interface Notice {
  kind: NoticeKind
  id: string
  code: OpsAlertCode
  data: OpsAlertData
  openedAt: Date
  resolvedAt: Date | null
  /** Rang du rappel (0 pour l'ouverture et la résolution) : le même d'un essai à l'autre. */
  rank: number
}

export function readOpenAlerts(store: AlertStore): Promise<AlertRow[]> {
  return store.opsAlert.findMany({ where: { resolvedAt: null }, orderBy: { openedAt: 'asc' } })
}

/** Ouvre une alerte ; null si un autre processus l'a déjà fait. */
export async function openAlert(store: AlertStore, input: { code: OpsAlertCode, key?: string, data?: OpsAlertData, openedAt?: Date, notifiedAt?: Date | null }, now: Date): Promise<AlertRow | null> {
  const { code, key = code, data = {}, openedAt = now, notifiedAt = null } = input
  try {
    return await store.opsAlert.create({ data: { code, openKey: key, data, openedAt, seenAt: now, notifiedAt } })
  }
  catch (error) {
    if (isUniqueViolation(error)) return null
    throw error
  }
}

/** Nouveau constat d'une alerte ouverte : date et mesures. */
export async function refreshAlert(store: AlertStore, id: string, data: OpsAlertData | undefined, now: Date): Promise<void> {
  await store.opsAlert.updateMany({ where: { id, resolvedAt: null }, data: { seenAt: now, ...(data ? { data } : {}) } })
}

/** Ferme une alerte que plus aucun processus ne constate ; false si un autre la voit encore ou l'a déjà fermée. */
export async function resolveAlert(store: AlertStore, id: string, now: Date): Promise<boolean> {
  const { count } = await store.opsAlert.updateMany({
    where: { id, resolvedAt: null, seenAt: { lte: new Date(now.getTime() - UNSEEN_MS) } },
    data: { resolvedAt: now, openKey: null, failures: 0 },
  })
  return count > 0
}

function noticeOf(row: AlertRow, now: number): { kind: NoticeKind, rank: number } | null {
  if (row.resolvedAt) return row.notifiedAt && !row.closedAt ? { kind: 'resolved', rank: 0 } : null
  if (!row.notifiedAt) return { kind: 'opened', rank: 0 }
  const every = reminderAfterMs(row.code as OpsAlertCode)
  // Une seconde de marge : la minuterie ne tombe pas exactement à l'heure.
  if (now - row.notifiedAt.getTime() < every - 1000) return null
  return { kind: 'reminder', rank: Math.max(1, Math.round((now - row.openedAt.getTime()) / every)) }
}

/** Alertes dont un message est dû : ouverture, rappel ou résolution. */
export async function readDueNotices(store: AlertStore, now: Date): Promise<{ row: AlertRow, notice: Notice }[]> {
  const rows = await store.opsAlert.findMany({
    where: {
      OR: [
        { resolvedAt: null },
        { resolvedAt: { gte: new Date(now.getTime() - CLOSING_NOTICE_MS) }, notifiedAt: { not: null }, closedAt: null },
      ],
    },
    orderBy: { openedAt: 'asc' },
  })
  return rows.flatMap((row) => {
    const due = noticeOf(row, now.getTime())
    if (!due) return []
    return [{ row, notice: { ...due, id: row.id, code: row.code as OpsAlertCode, data: readOpsAlertData(row.data), openedAt: row.openedAt, resolvedAt: row.resolvedAt } }]
  })
}

/** Réclame l'envoi : la date est avancée avant l'envoi, à condition que personne ne l'ait fait. */
export async function claimNotice(store: AlertStore, row: AlertRow, kind: NoticeKind, now: Date): Promise<boolean> {
  const { count } = kind === 'resolved'
    ? await store.opsAlert.updateMany({ where: { id: row.id, closedAt: null }, data: { closedAt: now } })
    : await store.opsAlert.updateMany({ where: { id: row.id, resolvedAt: null, notifiedAt: row.notifiedAt }, data: { notifiedAt: now } })
  return count > 0
}

/** Suite d'un envoi : en échec, la date revient en arrière pour un nouvel essai, cinq fois au plus. */
export async function settleNotice(store: AlertStore, row: AlertRow, kind: NoticeKind, delivered: boolean, now: Date): Promise<void> {
  if (delivered) {
    if (row.failures > 0) await store.opsAlert.updateMany({ where: { id: row.id }, data: { failures: 0 } })
    return
  }
  const giveUp = row.failures + 1 >= NOTICE_MAX_ATTEMPTS
  const failures = giveUp ? 0 : row.failures + 1
  if (kind === 'resolved') await store.opsAlert.updateMany({ where: { id: row.id, closedAt: now }, data: { failures, closedAt: giveUp ? now : null } })
  else await store.opsAlert.updateMany({ where: { id: row.id, notifiedAt: now }, data: { failures, notifiedAt: giveUp ? now : row.notifiedAt } })
}

/** Alertes de l'exploitation, pour l'interface : ouvertes, puis dernières résolues. */
export async function readOperationsAlerts(store: AlertStore, resolvedCount: number) {
  const operations = { code: { not: 'credentials.expiring' } }
  const [open, resolved] = await Promise.all([
    store.opsAlert.findMany({ where: { ...operations, resolvedAt: null }, orderBy: { openedAt: 'desc' } }),
    resolvedCount > 0 ? store.opsAlert.findMany({ where: { ...operations, resolvedAt: { not: null } }, orderBy: { resolvedAt: 'desc' }, take: resolvedCount }) : [],
  ])
  const summary = (row: AlertRow) => isOperationsAlertCode(row.code)
    ? [{ id: row.id, code: row.code, data: readOpsAlertData(row.data), openedAt: row.openedAt, notifiedAt: row.notifiedAt, resolvedAt: row.resolvedAt }]
    : []
  return { open: open.flatMap(summary), resolved: resolved.flatMap(summary) }
}

export async function purgeResolvedAlerts(store: AlertStore, now: Date): Promise<number> {
  const { count } = await store.opsAlert.deleteMany({ where: { resolvedAt: { lt: new Date(now.getTime() - OPS_ALERT_RETENTION_MS) } } })
  return count
}
