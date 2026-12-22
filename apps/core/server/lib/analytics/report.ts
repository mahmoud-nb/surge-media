import { addMonths, monthOfDay, type SpaceTotals } from '#shared/utils/analytics'
import type { EmailLocale } from '#shared/utils/users'
import type { User } from '../../generated/prisma/client'
import { statsReportMail } from '../mail/stats-report'
import { mailEnabled, sendMail } from '../mail/transport'
import { createAnalyticsCalendar } from './calendar'
import { mediaSpace } from './collector'
import { monthRange, readSpaceTotals, readStatsSeries, readTopMedia, resolveStatsScope, type StatsScope } from './read'
import { useAnalyticsSettings } from './settings'

/**
 * Rapport mensuel des statistiques par e-mail (architecture-analytics, AN-4), sur abonnement de chaque compte (page
 * « Mon compte »). Il porte sur les espaces que le compte lit **au moment de l'envoi** : un droit retiré ne laisse rien
 * filtrer. Envoyé par la maintenance horaire du serveur web ; `lastMonth` est avancé avant l'envoi, sous condition : de
 * plusieurs instances, une seule envoie.
 */

/** Essais au plus pour un mois, un par heure ; ensuite, rendez-vous au mois suivant. */
export const REPORT_MAX_ATTEMPTS = 5
export const REPORT_TOP_MEDIA = 5
export const REPORT_TOP_SPACES = 10

export interface StatsReport {
  /** `AAAAMM` dans le fuseau des statistiques. */
  month: number
  totals: SpaceTotals
  previous: SpaceTotals
  /** Espaces les plus servis ; `name` null : bibliothèque. Vide si le compte n'en lit qu'un. */
  spaces: { name: string | null, requests: number, bytes: number }[]
  media: { id: string, title: string, requests: number }[]
}

/** Dernier mois clos ; une heure de marge laisse chaque processus écrire ses derniers compteurs. */
export function lastClosedMonth(now: number, dayKey: (ms: number) => number): number {
  return addMonths(monthOfDay(dayKey(now - 3_600_000)), -1)
}

export function currentReportMonth(now = Date.now()): number {
  return lastClosedMonth(now, createAnalyticsCalendar(useAnalyticsSettings().timeZone).dayKey)
}

export async function buildStatsReport(scope: StatsScope, month: number): Promise<StatsReport> {
  const range = monthRange(month)
  const [{ totals }, { totals: previous }, spaces, top] = await Promise.all([
    readStatsSeries(scope, range),
    readStatsSeries(scope, monthRange(addMonths(month, -1))),
    readSpaceTotals(scope, range),
    // Quelques rangs de plus : les médias supprimés ou déplacés hors des espaces lisibles sont écartés ensuite.
    readTopMedia(scope, range, 'requests', REPORT_TOP_MEDIA * 4),
  ])
  const prisma = await usePrisma()
  const [projects, media] = await Promise.all([
    prisma.project.findMany({ where: { id: { in: spaces.filter(row => row.space !== 'library').map(row => row.space.slice('project:'.length)) } }, select: { id: true, name: true } }),
    prisma.media.findMany({ where: { id: { in: top.map(row => row.mediaId) }, deletedAt: null }, select: { id: true, title: true, originalName: true, projectId: true } }),
  ])
  const names = new Map(projects.map(project => [mediaSpace(project.id), project.name]))
  const details = new Map(media.filter(item => scope === null || scope.includes(mediaSpace(item.projectId))).map(item => [item.id, item]))
  return {
    month,
    totals,
    previous,
    spaces: scope?.length === 1
      ? []
      : spaces
          .filter(row => row.space === 'library' || names.has(row.space))
          .slice(0, REPORT_TOP_SPACES)
          .map(row => ({ name: names.get(row.space) ?? null, requests: row.requests, bytes: row.bytes })),
    media: top.flatMap((row) => {
      const item = details.get(row.mediaId)
      return item && row.requests > 0 ? [{ id: item.id, title: item.title || item.originalName, requests: row.requests }] : []
    }).slice(0, REPORT_TOP_MEDIA),
  }
}

async function sendReport(user: Pick<User, 'id' | 'role' | 'email'>, locale: EmailLocale, month: number): Promise<void> {
  const scope = await resolveStatsScope(user, 'all')
  // Plus aucun espace lisible : rien à dire, l'abonnement reste pour le jour où un projet est confié à ce compte.
  if (scope?.length === 0) return
  const site = String(useRuntimeConfig().siteUrl || '').replace(/\/+$/, '')
  await sendMail(undefined, statsReportMail({ locale, to: user.email, site, report: await buildStatsReport(scope, month) }))
}

export interface ReportRun {
  sent: number
  failed: number
}

/** Envoie les rapports du dernier mois clos qui ne sont pas encore partis. Un échec n'arrête pas les suivants. */
export async function sendDueStatsReports(now = Date.now()): Promise<ReportRun> {
  const run: ReportRun = { sent: 0, failed: 0 }
  if (!useAnalyticsSettings().enabled || !mailEnabled()) return run
  const month = currentReportMonth(now)
  const prisma = await usePrisma()
  const due = await prisma.statsReportSubscription.findMany({
    where: { lastMonth: { lt: month }, user: { isActive: true } },
    select: { userId: true, locale: true, lastMonth: true, failures: true, user: { select: { id: true, role: true, email: true } } },
    orderBy: { userId: 'asc' },
  })
  for (const { userId, locale, lastMonth, failures, user } of due) {
    const claimed = await prisma.statsReportSubscription.updateMany({ where: { userId, lastMonth }, data: { lastMonth: month } })
    if (claimed.count === 0) continue
    try {
      await sendReport(user, locale === 'en' ? 'en' : 'fr', month)
      run.sent++
      if (failures > 0) await prisma.statsReportSubscription.updateMany({ where: { userId }, data: { failures: 0 } })
    }
    catch (error) {
      run.failed++
      const giveUp = failures + 1 >= REPORT_MAX_ATTEMPTS
      console.error(`[surge-media] Rapport mensuel non envoyé (compte ${userId})${giveUp ? `, abandon après ${REPORT_MAX_ATTEMPTS} essais` : ', nouvel essai dans une heure'} :`, error instanceof Error ? error.message : error)
      await prisma.statsReportSubscription.updateMany({
        where: { userId, lastMonth: month },
        data: giveUp ? { failures: 0 } : { lastMonth, failures: failures + 1 },
      })
    }
  }
  return run
}

// ─── Abonnement du compte connecté ───────────────────────────────────────────

export interface StatsReportState {
  /** Statistiques actives et envoi d'e-mails configuré. */
  available: boolean
  enabled: boolean
  locale: EmailLocale | null
}

export async function readStatsReportState(userId: string): Promise<StatsReportState> {
  const prisma = await usePrisma()
  const row = await prisma.statsReportSubscription.findUnique({ where: { userId }, select: { locale: true } })
  return {
    available: useAnalyticsSettings().enabled && mailEnabled(),
    enabled: row !== null,
    locale: row ? (row.locale === 'en' ? 'en' : 'fr') : null,
  }
}

/** Abonne (premier rapport : le mois en cours, une fois clos), change la langue, ou désabonne. */
export async function writeStatsReport(userId: string, input: { enabled: boolean, locale: EmailLocale }): Promise<void> {
  const prisma = await usePrisma()
  if (!input.enabled) {
    await prisma.statsReportSubscription.deleteMany({ where: { userId } })
    return
  }
  await prisma.statsReportSubscription.upsert({
    where: { userId },
    create: { userId, locale: input.locale, lastMonth: currentReportMonth() },
    update: { locale: input.locale },
  })
}
