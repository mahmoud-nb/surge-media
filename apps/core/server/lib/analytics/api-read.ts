import type { H3Event } from 'h3'
import { API_STATS_MEDIA_MAX_RANK } from '#shared/schemas/api-stats'
import { ANALYTICS_OTHER_VALUE, dayIso, hourStart, monthIso, REFERRER_SPECIAL, type AnalyticsDimension, type AnalyticsPeriod } from '#shared/utils/analytics'
import type { ApiPrincipal, ApiProjectAccess } from '../api/context'
import { requireApiProject } from '../api/context'
import { decodeCursor, encodeCursor } from '../api/cursor'
import { apiProblem } from '../api/problem'
import { readBreakdown, readStatsSeries, readTopMedia, useStatsRange, type StatsInterval, type TopMediaSort } from './read'
import { useAnalytics } from './service'

/**
 * Statistiques de diffusion dans l'API v1 (architecture-analytics § 9.2, AN-2) : mêmes lectures que l'administration,
 * pour un projet, avec la portée `stats:read`. Clés secrètes et jetons personnels seulement : une clé publique est dans
 * le code d'un site, un jeton délégué dans un navigateur (AN15).
 */

/** Projet dont on lit les statistiques : 404 quand l'installation ne les compte pas. */
export async function requireApiStats(event: H3Event, principal: ApiPrincipal): Promise<ApiProjectAccess> {
  if (principal.type === 'publishable' || principal.type === 'delegated') {
    throw apiProblem('CREDENTIAL_NOT_ALLOWED', 'Delivery statistics are available to secret keys and personal tokens only.')
  }
  const access = await requireApiProject(event, principal, 'stats:read')
  if (!useAnalytics()) throw apiProblem('NOT_FOUND', 'Delivery statistics are disabled on this installation (NUXT_ANALYTICS_ENABLED=false).')
  return access
}

/** Libellé d'une tranche : heure UTC ISO, jour `AAAA-MM-JJ` ou mois `AAAA-MM` du fuseau des statistiques. */
export function apiPeriodLabel(interval: StatsInterval, key: number): string {
  if (interval === 'hour') return new Date(hourStart(key)).toISOString()
  return interval === 'day' ? dayIso(key) : monthIso(key)
}

/** Valeurs spéciales des répartitions, stables et en anglais dans l'API (l'administration les traduit). */
const SPECIAL_VALUES: Record<string, string> = {
  [ANALYTICS_OTHER_VALUE]: '(other)',
  [REFERRER_SPECIAL.ip]: '(ip-address)',
  [REFERRER_SPECIAL.admin]: '(administration)',
  [REFERRER_SPECIAL.app]: '(app)',
  [REFERRER_SPECIAL.direct]: '(direct)',
  [REFERRER_SPECIAL.unknown]: '(unknown)',
}

export function apiBreakdownValue(value: string): string {
  return SPECIAL_VALUES[value] ?? value
}

export async function readApiStats(projectId: string, period: AnalyticsPeriod) {
  const range = useStatsRange(period)
  const { series, totals } = await readStatsSeries([`project:${projectId}`], range)
  return {
    period,
    interval: range.interval,
    timeZone: range.timeZone,
    totals,
    series: series.map(({ key, start: _start, ...counters }) => ({ period: apiPeriodLabel(range.interval, key), ...counters })),
  }
}

/**
 * Médias les plus servis, en pages : le curseur porte le classement demandé (tri et période) et le rang de la page
 * suivante. Classement recalculé à chaque page (compteurs vivants) ; il s'arrête au rang 1 000.
 */
export async function readApiTopMedia(projectId: string, query: { period: AnalyticsPeriod, sort: TopMediaSort, limit: number, cursor?: string }) {
  const ranking = `${query.sort}:${query.period}`
  let skip = 0
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor, ranking)
    if (!cursor || typeof cursor.value !== 'number' || !Number.isInteger(cursor.value) || cursor.value < 0 || cursor.value >= API_STATS_MEDIA_MAX_RANK) {
      throw apiProblem('INVALID_CURSOR', 'This cursor was issued for another sort or period, or is unreadable.')
    }
    skip = cursor.value
  }
  const take = Math.min(query.limit, API_STATS_MEDIA_MAX_RANK - skip)
  const rows = await readTopMedia([`project:${projectId}`], useStatsRange(query.period), query.sort, take + 1, skip)
  const items = rows.slice(0, take)
  const next = skip + items.length
  const nextCursor = rows.length > take && next < API_STATS_MEDIA_MAX_RANK ? encodeCursor({ sort: ranking, value: next, id: items.at(-1)!.mediaId }) : null
  return { items, nextCursor }
}

export async function readApiBreakdown(projectId: string, period: AnalyticsPeriod, dimension: AnalyticsDimension) {
  const { values, total } = await readBreakdown([`project:${projectId}`], useStatsRange(period), dimension)
  return { dimension, values: values.map(row => ({ ...row, value: apiBreakdownValue(row.value) })), total }
}
