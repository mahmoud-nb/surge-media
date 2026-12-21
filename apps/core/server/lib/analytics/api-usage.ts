import { addDays, API_COUNTERS, API_RECENT_DAYS, apiCredentialKey, apiCredentialKeys, hourStart, type ApiTotals, type ApiUsagePeriod } from '#shared/utils/analytics'
import { createAnalyticsCalendar } from './calendar'
import { useStatsRange } from './read'
import { useAnalytics } from './service'
import { useAnalyticsSettings } from './settings'

/**
 * Utilisation de l'API par les clés et les jetons, pour l'administration (architecture-analytics § 9.1, AN-2) : appels
 * des 7 derniers jours dans les listes et avant une révocation, détail d'un identifiant (série, routes, statuts,
 * latence). Les appels des jetons délégués émis par une clé secrète ou un jeton personnel lui sont rattachés.
 */

export interface CredentialRef {
  /** Type de l'identifiant (`AccessToken.type`, en majuscules). */
  type: 'PUBLISHABLE' | 'SECRET' | 'PERSONAL'
  id: string
}

const lower = (credential: CredentialRef) => credential.type.toLowerCase()

/**
 * Appels de chaque identifiant ces 7 derniers jours (jours du fuseau des statistiques, aujourd'hui compris), délégués
 * compris ; null quand l'installation ne compte pas les statistiques.
 */
export async function readRecentCalls(credentials: readonly CredentialRef[], now = Date.now()): Promise<Map<string, number> | null> {
  if (!useAnalytics()) return null
  const calls = new Map(credentials.map(credential => [credential.id, 0]))
  if (credentials.length === 0) return calls
  const owners = new Map<string, string>()
  for (const credential of credentials) for (const key of apiCredentialKeys(lower(credential), credential.id)) owners.set(key, credential.id)
  const today = createAnalyticsCalendar(useAnalyticsSettings().timeZone).dayKey(now)
  const prisma = await usePrisma()
  const rows = await prisma.apiUsage.groupBy({
    by: ['credential'],
    where: { credential: { in: [...owners.keys()] }, bucket: 'day', period: { gte: addDays(today, -(API_RECENT_DAYS - 1)), lte: today } },
    _sum: { requests: true },
  })
  for (const row of rows) {
    const id = owners.get(row.credential)
    if (id) calls.set(id, calls.get(id)! + Number(row._sum.requests ?? 0))
  }
  return calls
}

/** Appels d'un identifiant tout juste avant sa révocation (avertissement), null sans statistiques. */
export async function readRecentCallsOf(credential: CredentialRef): Promise<number | null> {
  const calls = await readRecentCalls([credential])
  return calls ? calls.get(credential.id) ?? 0 : null
}

type Sums = Partial<Record<string, bigint | number | null>>
const totalsOf = (sums: Sums): ApiTotals => Object.fromEntries(API_COUNTERS.map(counter => [counter, Number(sums[counter] ?? 0)])) as ApiTotals
const sumAll = Object.fromEntries(API_COUNTERS.map(counter => [counter, true])) as Record<(typeof API_COUNTERS)[number], true>

export interface ApiUsageReport {
  period: ApiUsagePeriod
  interval: 'hour' | 'day'
  timeZone: string
  totals: ApiTotals & { clientErrors: number, serverErrors: number, delegated: number }
  series: { key: number, start: number | null, requests: number, errors: number }[]
  routes: { route: string, requests: number, errors: number, durationMs: number }[]
  statuses: { status: number, requests: number }[]
}

/** Nombre de routes détaillées (les plus appelées). */
export const API_USAGE_ROUTES = 20

/** Détail d'un identifiant sur la période (heures UTC sur 24 h, jours du fuseau sinon). */
export async function readApiUsage(credential: CredentialRef, period: ApiUsagePeriod, now = Date.now()): Promise<ApiUsageReport> {
  const range = useStatsRange(period, now)
  const interval = range.interval === 'hour' ? 'hour' : 'day'
  const keys = apiCredentialKeys(lower(credential), credential.id)
  const delegatedKey = keys.find(key => key !== apiCredentialKey(lower(credential), credential.id))
  const where = interval === 'hour'
    ? { credential: { in: keys }, bucket: 'hour', period: { gte: range.keys[0]!, lte: range.keys.at(-1)! } }
    : { credential: { in: keys }, bucket: 'day', period: { gte: range.days.from, lte: range.days.to } }
  const prisma = await usePrisma()
  const [byPeriod, byRoute, byCredential] = await Promise.all([
    prisma.apiUsage.groupBy({ by: ['period', 'status'], where, _sum: { requests: true } }),
    prisma.apiUsage.groupBy({ by: ['route', 'status'], where, _sum: sumAll }),
    prisma.apiUsage.groupBy({ by: ['credential'], where, _sum: sumAll }),
  ])

  const points = new Map(range.keys.map(key => [key, { requests: 0, errors: 0 }]))
  for (const row of byPeriod) {
    const point = points.get(row.period)
    if (!point) continue
    const requests = Number(row._sum.requests ?? 0)
    point.requests += requests
    if (row.status >= 400) point.errors += requests
  }

  const routes = new Map<string, { requests: number, errors: number, durationMs: number }>()
  const statuses = new Map<number, number>()
  let clientErrors = 0
  let serverErrors = 0
  for (const row of byRoute) {
    const sums = totalsOf(row._sum)
    const entry = routes.get(row.route) ?? { requests: 0, errors: 0, durationMs: 0 }
    entry.requests += sums.requests
    entry.durationMs += sums.durationMs
    if (row.status >= 400) entry.errors += sums.requests
    routes.set(row.route, entry)
    statuses.set(row.status, (statuses.get(row.status) ?? 0) + sums.requests)
    if (row.status >= 500) serverErrors += sums.requests
    else if (row.status >= 400) clientErrors += sums.requests
  }

  const totals = totalsOf({})
  let delegated = 0
  for (const row of byCredential) {
    const sums = totalsOf(row._sum)
    for (const counter of API_COUNTERS) totals[counter] += sums[counter]
    if (row.credential === delegatedKey) delegated += sums.requests
  }

  return {
    period,
    interval,
    timeZone: range.timeZone,
    totals: { ...totals, clientErrors, serverErrors, delegated },
    series: range.keys.map(key => ({ key, start: interval === 'hour' ? hourStart(key) : null, ...points.get(key)! })),
    routes: [...routes.entries()]
      .map(([route, entry]) => ({ route, ...entry }))
      .sort((a, b) => b.requests - a.requests || a.route.localeCompare(b.route))
      .slice(0, API_USAGE_ROUTES),
    statuses: [...statuses.entries()].map(([status, requests]) => ({ status, requests })).sort((a, b) => a.status - b.status),
  }
}
