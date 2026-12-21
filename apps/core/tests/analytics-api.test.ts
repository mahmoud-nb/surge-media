import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiStatsMediaQuerySchema, apiStatsQuerySchema } from '#shared/schemas/api-stats'
import { ANALYTICS_OTHER_VALUE, apiCredentialKey, apiCredentialKeys, REFERRER_SPECIAL } from '#shared/utils/analytics'
import { credentialScopes, DELEGATED_TOKEN_SCOPES, PROJECT_ROLE_SCOPES, TOKEN_OPTIONAL_SCOPES, TOKEN_SCOPES } from '#shared/utils/permissions'
import { apiCallerKey, apiMethod, apiRouteKey } from '../server/lib/analytics/api'
import { apiBreakdownValue, apiPeriodLabel, readApiTopMedia } from '../server/lib/analytics/api-read'
import { createAnalyticsCalendar } from '../server/lib/analytics/calendar'
import { addApiCall, createAnalyticsCollector, emptyApiTotals, MAX_API_ROWS_PER_BATCH } from '../server/lib/analytics/collector'
import { API_USAGE, batchSteps, flushBatches } from '../server/lib/analytics/flush'
import type { SqlStatement } from '../server/lib/analytics/sql'

/** Appels de l'API v1 et statistiques dans l'API (architecture-analytics § 6.2, § 9.2, AN-2). */

describe('route comptée', () => {
  it('gabarit de la route trouvée, jamais le chemin reçu', () => {
    expect(apiRouteKey('GET', '/api/v1/projects/:projectId/media')).toBe('GET /projects/{projectId}/media')
    expect(apiRouteKey('patch', '/api/v1/projects/:projectId/media/:mediaId')).toBe('PATCH /projects/{projectId}/media/{mediaId}')
    expect(apiRouteKey('GET', '/api/v1/me')).toBe('GET /me')
  })

  it('appel refusé avant la route, ou route hors de l\'API : « * »', () => {
    expect(apiRouteKey('GET', undefined)).toBe('GET *')
    expect(apiRouteKey('POST', '/api/admin/stats')).toBe('POST *')
    expect(apiRouteKey('GET', '/api/v1x/me')).toBe('GET *')
    expect(apiRouteKey('GET', '/api/v1/**')).toBe('GET *')
  })

  it('méthodes inconnues regroupées', () => {
    expect(apiMethod('get')).toBe('GET')
    expect(apiMethod('PROPFIND')).toBe('OTHER')
    expect(apiRouteKey('TRACE', '/api/v1/me')).toBe('OTHER /me')
  })

  it('identifiant : type et id (jeton délégué : son émetteur) ; aucun : « none »', () => {
    expect(apiCallerKey(undefined)).toBe('none')
    expect(apiCallerKey({ type: 'secret', credential: { id: 'k1' } })).toBe('secret:k1')
    expect(apiCallerKey({ type: 'delegated', credential: { id: 'k1' } })).toBe('delegated:k1')
    expect(apiCredentialKey('personal', 't1')).toBe('personal:t1')
    expect(apiCredentialKeys('secret', 'k1')).toEqual(['secret:k1', 'delegated:k1'])
    expect(apiCredentialKeys('personal', 't1')).toEqual(['personal:t1', 'delegated:t1'])
    expect(apiCredentialKeys('publishable', 'k2')).toEqual(['publishable:k2'])
  })
})

describe('collecte des appels', () => {
  const calendar = createAnalyticsCalendar('UTC')
  const start = Date.UTC(2026, 11, 21, 10, 0)

  it('tranches de durée cumulatives (≤ 100 ms, ≤ 500 ms, ≤ 2 s)', () => {
    const totals = emptyApiTotals()
    for (const duration of [12.4, 99.9, 100, 480, 1999, 2000, 15_000]) addApiCall(totals, duration)
    expect(totals).toEqual({ requests: 7, durationMs: 19_691, under100: 3, under500: 4, under2000: 6 })
  })

  it('additionne par espace, identifiant, route et statut', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    collector.apiCall('project:p1', 'secret:k1', 'GET /projects/{projectId}/media', 200, 40)
    collector.apiCall('project:p1', 'secret:k1', 'GET /projects/{projectId}/media', 200, 60)
    collector.apiCall('instance', 'none', 'GET *', 401, 2)
    const [batch] = collector.drain()
    expect(batch!.api.size).toBe(2)
    expect(batch!.api.get('project:p1\u0000secret:k1\u0000GET /projects/{projectId}/media\u0000200')).toEqual({ requests: 2, durationMs: 100, under100: 2, under500: 2, under2000: 2 })
    expect(batch!.spaces.size).toBe(0)
  })

  it('borné par lot', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    for (let index = 0; index < MAX_API_ROWS_PER_BATCH + 2; index++) collector.apiCall('instance', `secret:k${index}`, 'GET /me', 200, 1)
    const [batch] = collector.drain()
    expect(batch!.api.size).toBe(MAX_API_ROWS_PER_BATCH)
    expect(collector.takeOverflow()).toBe(2)
  })

  it('vidage : heure et jour de chaque ligne', async () => {
    const collector = createAnalyticsCollector(calendar, () => start + 5 * 60_000)
    collector.apiCall('project:p1', 'personal:t1', 'POST /projects/{projectId}/media', 201, 250)
    const statements: SqlStatement[] = []
    const report = await flushBatches(collector, collector.drain(), 'sqlite', { execute: async (statement) => {
      statements.push(statement)
    } })
    expect(report.error).toBeNull()
    expect(statements).toHaveLength(1)
    expect(statements[0]!.sql).toMatch(/^INSERT INTO "ApiUsage"/)
    expect(statements[0]!.params).toEqual([
      'project:p1', 'hour', 2026122110, 'personal:t1', 'POST /projects/{projectId}/media', 201, 1, 250, 0, 1, 1,
      'project:p1', 'day', 20261221, 'personal:t1', 'POST /projects/{projectId}/media', 201, 1, 250, 0, 1, 1,
    ])
    expect(API_USAGE.keys).toEqual(['space', 'bucket', 'period', 'credential', 'route', 'status'])
  })

  it('étape d\'écriture après les répartitions, avant la dernière diffusion', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    collector.add('project:p1', 'm1', { requests: 1 }, true)
    collector.apiCall('project:p1', 'secret:k1', 'GET /me', 200, 5)
    expect(batchSteps(collector.drain()[0]!).map(step => step.kind === 'rows' ? step.table.table : step.kind)).toEqual(['SpaceUsage', 'MediaUsage', 'ApiUsage', 'served'])
  })
})

describe('portée stats:read', () => {
  it('rôles de projet, clés secrètes et jetons personnels ; jamais clé publique ni jeton délégué', () => {
    for (const role of ['OWNER', 'DEVELOPER', 'EDITOR'] as const) expect(PROJECT_ROLE_SCOPES[role]).toContain('stats:read')
    expect(TOKEN_SCOPES).toContain('stats:read')
    expect(TOKEN_OPTIONAL_SCOPES).toContain('stats:read')
    expect(DELEGATED_TOKEN_SCOPES).not.toContain('stats:read')
    expect(credentialScopes({ type: 'PUBLISHABLE', scopes: ['media:read', 'stats:read'], ownProject: true })).not.toContain('stats:read')
  })
})

describe('statistiques dans l\'API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('paramètres', () => {
    expect(apiStatsQuerySchema.parse({})).toEqual({ period: '30d' })
    expect(apiStatsMediaQuerySchema.parse({ limit: '5' })).toEqual({ period: '30d', sort: 'requests', limit: 5 })
    expect(apiStatsMediaQuerySchema.safeParse({ limit: '500' }).success).toBe(false)
    expect(apiStatsQuerySchema.safeParse({ period: '1y' }).success).toBe(false)
  })

  it('libellés des tranches et valeurs spéciales en anglais', () => {
    expect(apiPeriodLabel('hour', 2026122109)).toBe('2026-12-21T09:00:00.000Z')
    expect(apiPeriodLabel('day', 20261221)).toBe('2026-12-21')
    expect(apiPeriodLabel('month', 202612)).toBe('2026-12')
    expect(apiBreakdownValue(ANALYTICS_OTHER_VALUE)).toBe('(other)')
    expect(apiBreakdownValue(REFERRER_SPECIAL.ip)).toBe('(ip-address)')
    expect(apiBreakdownValue(REFERRER_SPECIAL.direct)).toBe('(direct)')
    expect(apiBreakdownValue('www.example.com')).toBe('www.example.com')
  })

  it('médias les plus servis en pages : rang dans le curseur, lié au tri et à la période', async () => {
    const ranking = Array.from({ length: 7 }, (_, index) => ({ mediaId: `m${index}`, _sum: { requests: 100 - index, bytes: 10 } }))
    const groupBy = vi.fn(async ({ skip, take }: { skip: number, take: number }) => ranking.slice(skip, skip + take))
    vi.stubGlobal('usePrisma', async () => ({ mediaUsage: { groupBy } }))
    vi.stubGlobal('useRuntimeConfig', () => ({ analytics: { timeZone: 'UTC' } }))

    const first = await readApiTopMedia('p1', { period: '7d', sort: 'requests', limit: 3 })
    expect(first.items.map(item => item.mediaId)).toEqual(['m0', 'm1', 'm2'])
    expect(groupBy.mock.calls[0]![0]).toMatchObject({ where: { space: { in: ['project:p1'] } }, skip: 0, take: 4 })
    const second = await readApiTopMedia('p1', { period: '7d', sort: 'requests', limit: 3, cursor: first.nextCursor! })
    expect(second.items.map(item => item.mediaId)).toEqual(['m3', 'm4', 'm5'])
    const last = await readApiTopMedia('p1', { period: '7d', sort: 'requests', limit: 3, cursor: second.nextCursor! })
    expect(last).toMatchObject({ items: [{ mediaId: 'm6', requests: 94 }], nextCursor: null })

    await expect(readApiTopMedia('p1', { period: '30d', sort: 'requests', limit: 3, cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'INVALID_CURSOR' })
    await expect(readApiTopMedia('p1', { period: '7d', sort: 'bytes', limit: 3, cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'INVALID_CURSOR' })
  })
})
