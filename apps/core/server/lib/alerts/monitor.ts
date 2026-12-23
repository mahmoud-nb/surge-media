import { HEALTHY_EVALUATIONS, OPS_ALERT_CODES, type OperationsAlertCode, type OpsAlertCode, type OpsAlertData, judgeProbe, reminderAfterMs } from '#shared/utils/ops-alerts'
import type { PrismaClient } from '../../generated/prisma/client'
import { log } from '../log'
import { type AlertChannels, alertChannels, type AlertSubscriber, readSubscribers, sendNotices } from './channels'
import { databaseAnswers, type OpsVerdicts, type ProbeFailures, readLocalConditions, readStoredConditions } from './probes'
import { type AlertRow, claimNotice, type Notice, NOTICE_MAX_ATTEMPTS, openAlert, readDueNotices, readOpenAlerts, refreshAlert, resolveAlert, settleNotice } from './store'

/**
 * Évaluation des alertes d'exploitation (.claude/architecture-supervision.md § 5.2), chaque minute dans chaque processus
 * web (server/plugins/ops-alerts.ts) :
 *
 *   1. lire les conditions ; ouvrir une alerte, rafraîchir celle qui l'est, fermer celle que deux évaluations saines de
 *      suite démentent et que plus aucun autre processus ne constate ;
 *   2. réclamer puis envoyer les messages dus (ouverture, rappel, résolution).
 *
 * Base injoignable : rien ne peut être écrit ni partagé. L'alerte vit alors dans la mémoire du processus, qui prévient
 * lui-même (webhook, derniers abonnés connus) ; elle est écrite en base au retour de celle-ci, puis se ferme comme les
 * autres. Plusieurs instances privées de base préviennent donc chacune.
 */

export interface AlertMonitorDeps {
  store: () => Promise<PrismaClient>
  databaseAnswers: () => Promise<boolean>
  readLocal: (failures: ProbeFailures, now: number) => Promise<OpsVerdicts>
  readStored: (prisma: PrismaClient, now: number) => Promise<OpsVerdicts>
  readSubscribers: (prisma: PrismaClient) => Promise<AlertSubscriber[]>
  channels: (subscribers: readonly AlertSubscriber[]) => AlertChannels
  send: (notices: readonly Notice[], subscribers: readonly AlertSubscriber[]) => Promise<Set<string>>
}

/** Panne de la base vue par ce processus. */
interface Outage {
  openedAt: number
  notifiedAt: number | null
  attempts: number
}

const DATABASE_CODE = 'database.unreachable'
/** Marge pour reconnaître la même panne, constatée un peu plus tôt ou plus tard par une autre instance. */
const SAME_OUTAGE_MS = 10 * 60_000
/** Un passage bloqué plus longtemps (base figée en pleine lecture) ne retient plus les suivants. */
const STUCK_MS = 2 * 60_000

export function createAlertMonitor(deps: AlertMonitorDeps) {
  const failures: ProbeFailures = { storage: 0, database: 0 }
  const healthy = new Map<OperationsAlertCode, number>()
  let active = new Map<string, number>()
  let subscribers: AlertSubscriber[] = []
  let outage: Outage | null = null
  let firstFailureAt = 0
  let running: { since: number } | null = null

  const count = (rows: readonly { code: string }[]) => {
    active = new Map()
    for (const { code } of rows) active.set(code, (active.get(code) ?? 0) + 1)
  }

  async function apply(prisma: PrismaClient, verdicts: OpsVerdicts, now: Date): Promise<void> {
    const open = new Map((await readOpenAlerts(prisma)).map(row => [row.openKey ?? row.code, row]))
    for (const [code, verdict] of Object.entries(verdicts) as [OperationsAlertCode, OpsVerdicts[OperationsAlertCode]][]) {
      if (!verdict) continue
      const row = open.get(code)
      if (verdict.state !== 'ok') {
        healthy.delete(code)
        if (row) await refreshAlert(prisma, row.id, verdict.data, now)
        else if (verdict.state === 'firing') await opened(prisma, code, verdict.data, now)
        continue
      }
      if (!row) {
        healthy.delete(code)
        continue
      }
      const seen = (healthy.get(code) ?? 0) + 1
      healthy.set(code, seen)
      if (seen >= HEALTHY_EVALUATIONS && await resolveAlert(prisma, row.id, now)) {
        healthy.delete(code)
        log.info('ops.alert.resolved', { alert: code, alertId: row.id, durationMinutes: Math.round((now.getTime() - row.openedAt.getTime()) / 60_000) })
      }
    }
  }

  async function opened(prisma: PrismaClient, code: OperationsAlertCode, data: OpsAlertData | undefined, now: Date): Promise<void> {
    const row = await openAlert(prisma, { code, data }, now)
    if (row) log.warn('ops.alert.opened', { ...data, alert: code, alertId: row.id })
  }

  async function notify(prisma: PrismaClient, now: Date): Promise<void> {
    const { mail, webhook } = deps.channels(subscribers)
    if (!mail && !webhook) return
    const claimed: { row: AlertRow, notice: Notice }[] = []
    for (const due of await readDueNotices(prisma, now)) {
      // Clés et jetons : autres destinataires (credentials.ts).
      if (due.notice.code === 'credentials.expiring') continue
      if (await claimNotice(prisma, due.row, due.notice.kind, now)) claimed.push(due)
    }
    if (claimed.length === 0) return
    const delivered = await deps.send(claimed.map(({ notice }) => notice), subscribers)
    for (const { row, notice } of claimed) await settleNotice(prisma, row, notice.kind, delivered.has(notice.id), now)
  }

  /** Base injoignable : alerte tenue en mémoire. */
  async function withoutDatabase(now: number): Promise<void> {
    failures.database++
    if (failures.database === 1) firstFailureAt = now
    if (!outage) {
      if (judgeProbe(failures.database).state !== 'firing') return
      outage = { openedAt: firstFailureAt, notifiedAt: null, attempts: 0 }
      log.warn('ops.alert.opened', { alert: DATABASE_CODE })
    }
    active.set(DATABASE_CODE, 1)
    const reminder = outage.notifiedAt !== null
    if (reminder && now - outage.notifiedAt! < reminderAfterMs(DATABASE_CODE) - 1000) return
    const { mail, webhook } = deps.channels(subscribers)
    if (!mail && !webhook) return
    const id = `database_${Math.floor(outage.openedAt / 1000)}`
    const delivered = await deps.send([{
      kind: reminder ? 'reminder' : 'opened',
      id,
      code: DATABASE_CODE,
      data: {},
      openedAt: new Date(outage.openedAt),
      resolvedAt: null,
      rank: reminder ? Math.max(1, Math.round((now - outage.openedAt) / reminderAfterMs(DATABASE_CODE))) : 0,
    }], subscribers)
    outage.attempts++
    if (!delivered.has(id) && outage.attempts < NOTICE_MAX_ATTEMPTS) return
    outage.notifiedAt = now
    outage.attempts = 0
  }

  /** Retour de la base : la panne y est écrite, une seule fois pour toutes les instances. */
  async function recordOutage(prisma: PrismaClient, now: Date): Promise<void> {
    if (!outage) return
    const { openedAt, notifiedAt } = outage
    const known = await prisma.opsAlert.findFirst({ where: { code: DATABASE_CODE, openedAt: { gte: new Date(openedAt - SAME_OUTAGE_MS) } }, select: { id: true } })
    if (!known) await openAlert(prisma, { code: DATABASE_CODE, openedAt: new Date(openedAt), notifiedAt: notifiedAt === null ? null : new Date(notifiedAt) }, now)
    outage = null
  }

  /** false : base injoignable. */
  async function evaluate(now: number): Promise<boolean> {
    const [answers, local] = await Promise.all([deps.databaseAnswers(), deps.readLocal(failures, now)])
    if (!answers) {
      await withoutDatabase(now)
      return false
    }
    failures.database = 0
    const at = new Date(now)
    const prisma = await deps.store()
    await recordOutage(prisma, at)
    const stored = await deps.readStored(prisma, now)
    subscribers = await deps.readSubscribers(prisma)
    await apply(prisma, { ...local, ...stored, [DATABASE_CODE]: { state: 'ok' } }, at)
    await notify(prisma, at)
    count(await readOpenAlerts(prisma))
    return true
  }

  return {
    /** Un passage, ignoré si le précédent n'est pas fini ; renvoie false si la base ne répond pas. */
    async run(now = Date.now()): Promise<boolean> {
      if (running && now - running.since < STUCK_MS) return false
      const current = running = { since: now }
      try {
        return await evaluate(now)
      }
      finally {
        if (running === current) running = null
      }
    },
    /** Alertes ouvertes au dernier passage, par condition (`/metrics`). */
    active(): Record<OpsAlertCode, number> {
      return Object.fromEntries(OPS_ALERT_CODES.map(code => [code, active.get(code) ?? 0])) as Record<OpsAlertCode, number>
    },
  }
}

export type AlertMonitor = ReturnType<typeof createAlertMonitor>

let monitor: AlertMonitor | undefined

/** Surveillance de ce processus ; créée par le plugin, absente d'un processus de travail. */
export function useAlertMonitor(): AlertMonitor | undefined {
  return monitor
}

export function startAlertMonitor(): AlertMonitor {
  monitor ??= createAlertMonitor({
    store: () => usePrisma(),
    databaseAnswers,
    readLocal: readLocalConditions,
    readStored: readStoredConditions,
    readSubscribers,
    channels: alertChannels,
    send: sendNotices,
  })
  return monitor
}
