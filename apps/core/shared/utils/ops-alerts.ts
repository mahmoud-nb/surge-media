import { formatBytes } from './bytes'
import { EXPIRING_SOON_DAYS } from './dashboard'

/**
 * Alertes d'exploitation (.claude/architecture-supervision.md § 5, SV-3) : conditions, seuils et valeurs affichées.
 * Seuils partagés par le serveur (server/lib/alerts), le tableau de bord et `surge-media diagnose` ; ceux de
 * docker/monitoring/alerts.yml (Prometheus) les suivent. Fonctions pures, testées (tests/ops-alerts.test.ts).
 */

/** Conditions surveillées. Le code est une interface publique (webhook, journal, métrique) : ne pas le renommer. */
export const OPS_ALERT_CODES = [
  'disk.low',
  'storage.unreachable',
  'database.unreachable',
  'database.pressure',
  'video.stuck',
  'video.failures',
  'webhooks.backlog',
  'http.errors',
  'license.expiring',
  'credentials.expiring',
] as const
export type OpsAlertCode = (typeof OPS_ALERT_CODES)[number]

/** Alertes adressées à l'exploitation ; `credentials.expiring` prévient les propriétaires du projet ou le titulaire. */
export type OperationsAlertCode = Exclude<OpsAlertCode, 'credentials.expiring'>

export function isOperationsAlertCode(code: string): code is OperationsAlertCode {
  return code !== 'credentials.expiring' && (OPS_ALERT_CODES as readonly string[]).includes(code)
}

// ─── Seuils ──────────────────────────────────────────────────────────────────

const GIB = 1024 ** 3
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** Espace disque : toujours bas sous 1 Gio… */
export const DISK_LOW_BYTES = GIB
/** … ou sous 5 % du volume, sans dépasser 20 Gio : 5 % de 4 To laissent encore 200 Go. */
export const DISK_LOW_SHARE = 0.05
export const DISK_LOW_SHARE_MAX_BYTES = 20 * GIB
/** Sonde du stockage ou de la base en échec : minutes de suite avant d'alerter. */
export const PROBE_FAILURES = 3
/** Tâche vidéo en attente sans aucune en cours. */
export const VIDEO_STUCK_MS = 30 * MINUTE_MS
/** Traitements vidéo en échec définitif sur la dernière heure. */
export const VIDEO_FAILURES = 5
export const VIDEO_FAILURES_WINDOW_MS = HOUR_MS
/** Livraisons de webhooks en attente. */
export const WEBHOOK_BACKLOG = 10_000
/** Réponses 5xx : part des requêtes et nombre au moins, sur 10 minutes. */
export const HTTP_ERROR_SHARE = 0.02
export const HTTP_ERROR_MIN = 20
export const HTTP_ERROR_WINDOW_MINUTES = 10
/** Clé secrète ou jeton personnel : jours avant l'échéance (même seuil que le tableau de bord). */
export const CREDENTIAL_EXPIRING_DAYS = EXPIRING_SOON_DAYS

/** Évaluations saines de suite avant de résoudre une alerte. */
export const HEALTHY_EVALUATIONS = 2
/** Conservation des alertes résolues. */
export const OPS_ALERT_RETENTION_MS = 90 * DAY_MS

/**
 * Rappel tant que l'alerte reste ouverte : chaque jour ; chaque semaine pour la licence, qui se prépare un mois à
 * l'avance ; une seule fois, la veille de l'échéance, pour une clé ou un jeton.
 */
export function reminderAfterMs(code: OpsAlertCode): number {
  if (code === 'license.expiring') return 7 * DAY_MS
  if (code === 'credentials.expiring') return (CREDENTIAL_EXPIRING_DAYS - 1) * DAY_MS
  return DAY_MS
}

/** Espace libre (octets) sous lequel un volume de cette taille est bas. */
export function diskLowThreshold(total: number): number {
  return Math.max(DISK_LOW_BYTES, Math.min(total * DISK_LOW_SHARE, DISK_LOW_SHARE_MAX_BYTES))
}

export function isDiskLow(disk: { free: number, total: number }): boolean {
  return disk.free < diskLowThreshold(disk.total)
}

// ─── Verdicts ────────────────────────────────────────────────────────────────

/** Mesures d'une alerte (JSON à plat) : jamais de chemin, d'adresse ni de secret. */
export type OpsAlertData = Record<string, string | number | null | readonly string[]>

/**
 * `firing` : condition remplie. `holding` : pas assez pour ouvrir une alerte, trop pour fermer celle qui l'est (évite
 * d'osciller autour du seuil). `ok` : sain.
 */
export interface OpsVerdict {
  state: 'firing' | 'holding' | 'ok'
  data?: OpsAlertData
}

const OK: OpsVerdict = { state: 'ok' }

export type DiskRole = 'storage' | 'database' | 'temp'

export interface DiskUsage {
  /** Usages du volume : stockage des médias, base SQLite, dossier temporaire. */
  roles: DiskRole[]
  free: number
  total: number
}

/** Volume le plus à l'étroit, rapporté à son seuil. */
export function judgeDisks(disks: readonly DiskUsage[]): OpsVerdict {
  const margin = (disk: DiskUsage) => disk.free / diskLowThreshold(disk.total)
  const worst = disks.reduce<DiskUsage | null>((found, disk) => found && margin(found) <= margin(disk) ? found : disk, null)
  if (!worst || margin(worst) >= 1.2) return OK
  return { state: margin(worst) < 1 ? 'firing' : 'holding', data: { roles: worst.roles, free: worst.free, total: worst.total } }
}

/** `failures` : échecs de suite de la sonde, le dernier compris. */
export function judgeProbe(failures: number): OpsVerdict {
  if (failures === 0) return OK
  return { state: failures >= PROBE_FAILURES ? 'firing' : 'holding' }
}

export function judgeVideoQueue(queue: { queued: number, running: number, oldestSince: number | null }, now: number): OpsVerdict {
  if (queue.running > 0 || queue.oldestSince === null || now - queue.oldestSince < VIDEO_STUCK_MS) return OK
  return { state: 'firing', data: { queued: queue.queued, since: new Date(queue.oldestSince).toISOString() } }
}

export function judgeVideoFailures(failed: number): OpsVerdict {
  if (failed < VIDEO_FAILURES / 2) return OK
  return { state: failed >= VIDEO_FAILURES ? 'firing' : 'holding', data: { failed } }
}

export function judgeWebhookBacklog(queued: number): OpsVerdict {
  if (queued <= WEBHOOK_BACKLOG / 2) return OK
  return { state: queued > WEBHOOK_BACKLOG ? 'firing' : 'holding', data: { queued } }
}

export function judgeHttpErrors({ requests, errors }: { requests: number, errors: number }): OpsVerdict {
  const share = requests > 0 ? errors / requests : 0
  if (errors < HTTP_ERROR_MIN / 2 || share <= HTTP_ERROR_SHARE / 2) return OK
  return {
    state: errors >= HTTP_ERROR_MIN && share > HTTP_ERROR_SHARE ? 'firing' : 'holding',
    data: { requests, errors, share: Math.round(share * 1000) / 1000 },
  }
}

// ─── Textes ──────────────────────────────────────────────────────────────────

/** Clé de traduction d'une condition (`opsAlerts.disk_low`) : un point séparerait deux niveaux. */
export function opsAlertKey(code: OperationsAlertCode): string {
  return code.replace('.', '_')
}

export interface OpsAlertFormat {
  locale: string
  /** Texte traduit sous `opsAlerts.` (`roles.storage`). */
  label: (key: string, params?: Record<string, string>) => string
  date: (iso: string) => string
}

/** Valeurs insérées dans le texte d'une alerte ; une mesure absente donne « — ». */
export function opsAlertParams(code: OperationsAlertCode, data: OpsAlertData, { locale, label, date }: OpsAlertFormat): Record<string, string> {
  const number = (value: unknown) => typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : '—'
  const day = (value: unknown) => typeof value === 'string' && value ? date(value) : '—'
  switch (code) {
    case 'disk.low': {
      const roles = (Array.isArray(data.roles) ? data.roles as string[] : []).map(role => label(`roles.${role}`))
      return {
        free: typeof data.free === 'number' ? formatBytes(data.free, locale) : '—',
        total: typeof data.total === 'number' ? formatBytes(data.total, locale) : '—',
        roles: new Intl.ListFormat(locale, { type: 'conjunction' }).format(roles),
      }
    }
    case 'database.pressure':
      return { busy: number(data.busy), slow: number(data.slow), loaded: number(data.loaded) }
    case 'video.stuck':
      return { queued: number(data.queued), since: day(data.since) }
    case 'video.failures':
      return { failed: number(data.failed) }
    case 'webhooks.backlog':
      return { queued: number(data.queued) }
    case 'http.errors':
      return {
        errors: number(data.errors),
        requests: number(data.requests),
        share: typeof data.share === 'number' ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(data.share) : '—',
      }
    case 'license.expiring': {
      const state = data.state === 'grace' || data.state === 'expired' ? data.state : 'expiring'
      return { detail: label(`license_states.${state}`, { date: day(data.expiresAt), end: day(data.graceEndsAt) }) }
    }
    default:
      return {}
  }
}

/** Données lues en base (JSON) : un objet, sinon rien. */
export function readOpsAlertData(value: unknown): OpsAlertData {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as OpsAlertData : {}
}

// ─── Webhook d'exploitation ──────────────────────────────────────────────────

export const OPS_EVENT_TYPES = ['ops.alert.opened', 'ops.alert.resolved', 'ops.alert.test'] as const
export type OpsEventType = (typeof OPS_EVENT_TYPES)[number]
