import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addDays,
  addMonths,
  ANALYTICS_MAX_VALUES,
  ANALYTICS_OTHER_VALUE,
  dayIso,
  hourKey,
  hourStart,
  monthOfDay,
  parseDayIso,
  purgeBounds,
  REFERRER_SPECIAL,
  SPACE_COUNTERS,
} from '#shared/utils/analytics'
import { analyticsPurgeQuerySchema, statsMediaQuerySchema, statsQuerySchema, statsRecentQuerySchema } from '#shared/schemas/analytics'
import { mediaListQuerySchema } from '#shared/schemas/media'
import { createAnalyticsCalendar, WINDOW_MS } from '../server/lib/analytics/calendar'
import { clientFamily, createRequestClassifier, formatOfMime, referrerHost } from '../server/lib/analytics/classify'
import { createAnalyticsCollector, MAX_MEDIA_PER_BATCH, mediaSpace } from '../server/lib/analytics/collector'
import { batchSteps, flushBatches, MEDIA_USAGE, SPACE_USAGE, USAGE_BREAKDOWN } from '../server/lib/analytics/flush'
import { maintenanceCutoffs } from '../server/lib/analytics/maintenance'
import { listStatsSpaces, readDashboardDelivery, resolveStatsScope, statsRange } from '../server/lib/analytics/read'
import { resolveAnalyticsSettings } from '../server/lib/analytics/settings'
import { buildIncrementStatement, buildLastServedStatement, chunk, mergeIncrementRows, type SqlStatement } from '../server/lib/analytics/sql'

describe('tranches', () => {
  it('heure UTC, jour, mois', () => {
    const ms = Date.UTC(2026, 11, 21, 15, 42)
    expect(hourKey(ms)).toBe(2026122115)
    expect(hourStart(2026122115)).toBe(Date.UTC(2026, 11, 21, 15))
    expect(monthOfDay(20261221)).toBe(202612)
    expect(dayIso(20260105)).toBe('2026-01-05')
  })

  it('calcul de dates sur le calendrier', () => {
    expect(addDays(20261231, 1)).toBe(20270101)
    expect(addDays(20260301, -1)).toBe(20260228)
    expect(addDays(20240301, -1)).toBe(20240229)
    expect(addDays(20261221, -90)).toBe(20260922)
    expect(addMonths(202612, 1)).toBe(202701)
    expect(addMonths(202601, -1)).toBe(202512)
    expect(addMonths(202603, -15)).toBe(202412)
  })

  it('jours dans le fuseau des statistiques, changements d\'heure compris', () => {
    const paris = createAnalyticsCalendar('Europe/Paris')
    // 23 h 30 UTC le 21 décembre = 0 h 30 à Paris le 22.
    expect(paris.dayKey(Date.UTC(2026, 11, 21, 23, 30))).toBe(20261222)
    // Passage à l'heure d'été (29 mars 2026, 2 h → 3 h) : 22 h 30 UTC le 28 = 23 h 30 le 28.
    expect(paris.dayKey(Date.UTC(2026, 2, 28, 22, 30))).toBe(20260328)
    expect(paris.dayKey(Date.UTC(2026, 2, 28, 23, 0))).toBe(20260329)
    // Été : minuit à Paris = 22 h UTC.
    expect(paris.dayKey(Date.UTC(2026, 6, 14, 21, 59))).toBe(20260714)
    expect(paris.dayKey(Date.UTC(2026, 6, 14, 22, 0))).toBe(20260715)
    expect(createAnalyticsCalendar('UTC').dayKey(Date.UTC(2026, 6, 14, 23, 59))).toBe(20260714)
  })

  it('une fenêtre d\'un quart d\'heure appartient à une seule heure UTC et un seul jour local', () => {
    const kathmandu = createAnalyticsCalendar('Asia/Kathmandu') // UTC+5:45
    // Minuit à Katmandou = 18 h 15 UTC la veille.
    const before = kathmandu.window(Date.UTC(2026, 11, 21, 18, 14))
    const after = kathmandu.window(Date.UTC(2026, 11, 21, 18, 15))
    expect(before.end - before.start).toBe(WINDOW_MS)
    expect(before.day).toBe(20261221)
    expect(after.day).toBe(20261222)
    expect(after.hour).toBe(2026122118)
  })

  it('fuseau inconnu : UTC', () => {
    expect(createAnalyticsCalendar('Mars/Olympus').timeZone).toBe('UTC')
  })
})

describe('sites d\'affichage', () => {
  it('domaine seulement, valeurs spéciales', () => {
    expect(referrerHost('https://www.Example.com:8443/blog/post?id=1', null)).toBe('www.example.com')
    expect(referrerHost(undefined, null)).toBe(REFERRER_SPECIAL.direct)
    expect(referrerHost('', null)).toBe(REFERRER_SPECIAL.direct)
    expect(referrerHost('android-app://com.example.app/', null)).toBe(REFERRER_SPECIAL.app)
    expect(referrerHost('http://192.168.1.10/page', null)).toBe(REFERRER_SPECIAL.ip)
    expect(referrerHost('http://[::1]:3000/', null)).toBe(REFERRER_SPECIAL.ip)
    expect(referrerHost('https://media.example.com/admin/media', 'media.example.com')).toBe(REFERRER_SPECIAL.admin)
    expect(referrerHost('not a url', null)).toBe(REFERRER_SPECIAL.unknown)
    expect(referrerHost('ftp://files.example.com/', null)).toBe(REFERRER_SPECIAL.unknown)
    expect(referrerHost('https://example.com./', null)).toBe('example.com')
  })
})

describe('familles de clients', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36'
  it('navigateur, robot, outil, application', () => {
    expect(clientFamily(chrome, false)).toEqual({ family: 'browser', robot: null })
    expect(clientFamily(chrome, true)).toEqual({ family: 'credential', robot: null })
    expect(clientFamily('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', false)).toEqual({ family: 'robot', robot: 'google' })
    expect(clientFamily('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', false).robot).toBe('bing')
    expect(clientFamily('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', false).robot).toBe('social')
    expect(clientFamily('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', false).robot).toBe('social')
    expect(clientFamily('Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)', false).robot).toBe('seo')
    expect(clientFamily('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)', false).robot).toBe('other')
    expect(clientFamily('curl/8.7.1', false)).toEqual({ family: 'tool', robot: null })
    expect(clientFamily('python-requests/2.32.3', false).family).toBe('tool')
    expect(clientFamily(undefined, false).family).toBe('tool')
  })

  it('classement mis en cache', () => {
    const classifier = createRequestClassifier('media.example.com')
    expect(classifier.client(chrome, false)).toEqual(classifier.client(chrome, false))
    expect(classifier.referrer('https://shop.example.org/p/1')).toBe('shop.example.org')
    expect(classifier.referrer('https://media.example.com/admin')).toBe(REFERRER_SPECIAL.admin)
  })

  it('format servi', () => {
    expect(formatOfMime('image/jpeg')).toBe('jpg')
    expect(formatOfMime('image/avif')).toBe('avif')
    expect(formatOfMime('application/vnd.apple.mpegurl')).toBe('m3u8')
    expect(formatOfMime('video/mp4; codecs="avc1"')).toBe('mp4')
    expect(formatOfMime('audio/x-flac')).toBe('flac')
  })
})

describe('collecteur', () => {
  const calendar = createAnalyticsCalendar('UTC')
  const start = Date.UTC(2026, 11, 21, 10, 0)

  it('additionne par média et par espace', () => {
    const collector = createAnalyticsCollector(calendar, () => start + 1000)
    collector.add('project:p1', 'm1', { requests: 1, bytes: 100 }, true)
    collector.add('project:p1', 'm1', { requests: 1, bytes: 50, savedBytes: 900 })
    collector.add('project:p1', 'm2', { notModified: 1 }, true)
    collector.generation('project:p1')
    const [batch] = collector.drain()
    expect(batch!.window.hour).toBe(2026122110)
    expect(batch!.spaces.get('project:p1')).toMatchObject({ requests: 2, bytes: 150, savedBytes: 900, notModified: 1, generations: 1 })
    expect(batch!.media.get('m1|project:p1')).toMatchObject({ requests: 2, bytes: 150 })
    expect([...batch!.served].sort()).toEqual(['m1', 'm2'])
    expect(collector.drain()).toEqual([])
  })

  it('ferme la fenêtre au quart d\'heure suivant', () => {
    let now = start + 14 * 60_000
    const collector = createAnalyticsCollector(calendar, () => now)
    collector.add('library', 'm1', { requests: 1 })
    now = start + 16 * 60_000
    collector.add('library', 'm1', { requests: 3 })
    const batches = collector.drain()
    expect(batches.map(batch => batch.window.start)).toEqual([start, start + WINDOW_MS])
    expect(batches.map(batch => batch.spaces.get('library')!.requests)).toEqual([1, 3])
  })

  it('borne les valeurs d\'une dimension par jour', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    for (let index = 0; index < ANALYTICS_MAX_VALUES + 5; index++) collector.breakdown('library', 'referrer', `site${index}.example`, 1, 0)
    collector.breakdown('library', 'referrer', 'site0.example', 1, 0)
    const [batch] = collector.drain()
    expect(batch!.breakdowns.size).toBe(ANALYTICS_MAX_VALUES + 1)
    expect(batch!.breakdowns.get(`library\u0000referrer\u0000${ANALYTICS_OTHER_VALUE}`)).toEqual({ requests: 5, bytes: 0 })
    expect(batch!.breakdowns.get('library\u0000referrer\u0000site0.example')).toEqual({ requests: 2, bytes: 0 })
  })

  it('pays : liste fermée, jamais regroupés', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    for (let index = 0; index < ANALYTICS_MAX_VALUES + 5; index++) collector.breakdown('library', 'country', `C${index}`, 1, 0)
    expect(collector.drain()[0]!.breakdowns.size).toBe(ANALYTICS_MAX_VALUES + 5)
  })

  it('au-delà de 50 000 médias, les totaux de l\'espace seulement', () => {
    const collector = createAnalyticsCollector(calendar, () => start)
    for (let index = 0; index < MAX_MEDIA_PER_BATCH + 3; index++) collector.add('library', `m${index}`, { requests: 1 }, true)
    const [batch] = collector.drain()
    expect(batch!.media.size).toBe(MAX_MEDIA_PER_BATCH)
    expect(batch!.spaces.get('library')!.requests).toBe(MAX_MEDIA_PER_BATCH + 3)
    expect(collector.takeOverflow()).toBe(3)
  })

  it('espace d\'un média', () => {
    expect(mediaSpace(null)).toBe('library')
    expect(mediaSpace('abc')).toBe('project:abc')
  })
})

describe('SQL additif', () => {
  const spec = { table: 'SpaceUsage', keys: ['space', 'bucket', 'period'], counters: ['requests', 'bytes'] }
  const rows = [['library', 'day', 20261221, 3, 300], ['project:p1', 'day', 20261221, 1, 10]]

  it('SQLite et PostgreSQL : ON CONFLICT … excluded', () => {
    const sqlite = buildIncrementStatement('sqlite', spec, rows)!
    expect(sqlite.sql).toBe('INSERT INTO "SpaceUsage" ("space", "bucket", "period", "requests", "bytes") VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?) '
      + 'ON CONFLICT ("space", "bucket", "period") DO UPDATE SET "requests" = "SpaceUsage"."requests" + excluded."requests", "bytes" = "SpaceUsage"."bytes" + excluded."bytes"')
    expect(sqlite.params).toEqual(rows.flat())
    const postgres = buildIncrementStatement('postgresql', spec, rows)!
    expect(postgres.sql).toContain('VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $9, $10)')
  })

  it('MySQL et MariaDB : ON DUPLICATE KEY … VALUES()', () => {
    const mysql = buildIncrementStatement('mysql', spec, rows)!
    expect(mysql.sql).toBe('INSERT INTO `SpaceUsage` (`space`, `bucket`, `period`, `requests`, `bytes`) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?) '
      + 'ON DUPLICATE KEY UPDATE `requests` = `requests` + VALUES(`requests`), `bytes` = `bytes` + VALUES(`bytes`)')
  })

  it('lignes de même clé fusionnées (PostgreSQL : une ligne touchée une fois par instruction)', () => {
    const month = [['library', 'month', 202608, 10, 100], ['project:p1', 'month', 202608, 1, 1], ['library', 'month', 202608, 5, 50]]
    expect(mergeIncrementRows(spec, month)).toEqual([['library', 'month', 202608, 15, 150], ['project:p1', 'month', 202608, 1, 1]])
    const statement = buildIncrementStatement('postgresql', spec, month)!
    expect(statement.params).toEqual(['library', 'month', 202608, 15, 150, 'project:p1', 'month', 202608, 1, 1])
    expect(statement.sql).toContain('VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $9, $10) ON CONFLICT')
  })

  it('lignes vides ou incomplètes', () => {
    expect(buildIncrementStatement('sqlite', spec, [])).toBeNull()
    expect(() => buildIncrementStatement('sqlite', spec, [['library', 'day', 1]])).toThrow(TypeError)
  })

  it('dernière diffusion : jamais reculée, sans updatedAt', () => {
    const statement = buildLastServedStatement('postgresql', ['a', 'b'], 2026122110)!
    expect(statement.sql).toBe('UPDATE "Media" SET "lastServedHour" = $1 WHERE "id" IN ($2, $3) AND ("lastServedHour" IS NULL OR "lastServedHour" < $4)')
    expect(statement.params).toEqual([2026122110, 'a', 'b', 2026122110])
    expect(buildLastServedStatement('mysql', ['a'], 1)!.sql).toContain('UPDATE `Media` SET `lastServedHour` = ?')
    expect(buildLastServedStatement('sqlite', [], 1)).toBeNull()
  })

  it('lots de 500', () => {
    expect(chunk(Array.from({ length: 1201 }, (_, index) => index)).map(part => part.length)).toEqual([500, 500, 201])
  })
})

describe('vidage', () => {
  const calendar = createAnalyticsCalendar('UTC')
  const now = Date.UTC(2026, 11, 21, 10, 5)

  function filledCollector() {
    const collector = createAnalyticsCollector(calendar, () => now)
    collector.add('project:p1', 'm1', { requests: 2, bytes: 100 }, true)
    collector.breakdown('project:p1', 'format', 'avif', 2, 100)
    return collector
  }

  it('écrit heure et jour de l\'espace, jour du média, répartitions, dernière diffusion', async () => {
    const collector = filledCollector()
    const statements: SqlStatement[] = []
    const report = await flushBatches(collector, collector.drain(), 'sqlite', { execute: async (statement) => {
      statements.push(statement)
    } })
    expect(report.error).toBeNull()
    expect(statements.map(statement => statement.sql.match(/^(?:INSERT INTO|UPDATE) ("\w+")/)![1])).toEqual(['"SpaceUsage"', '"MediaUsage"', '"UsageBreakdown"', '"Media"'])
    expect(statements[0]!.params.slice(0, 4)).toEqual(['project:p1', 'hour', 2026122110, 2])
    expect(statements[0]!.params.slice(3 + SPACE_COUNTERS.length, 7 + SPACE_COUNTERS.length)).toEqual(['project:p1', 'day', 20261221, 2])
    expect(statements[1]!.params.slice(0, 5)).toEqual(['m1', 'project:p1', 'day', 20261221, 2])
    expect(statements[2]!.params).toEqual(['project:p1', 'day', 20261221, 'format', 'avif', 2, 100])
    expect(report.rows).toBe(4)
  })

  it('échec : seules les lignes non écrites sont remises, abandon après trois essais', async () => {
    const collector = filledCollector()
    let calls = 0
    const failing = { execute: async () => {
      calls++
      // L'espace s'écrit, le média échoue.
      if (calls === 2) throw new Error('busy')
    } }
    const report = await flushBatches(collector, collector.drain(), 'sqlite', failing)
    expect(report.error).toBeInstanceOf(Error)
    const [retry] = collector.drain()
    expect(retry!.spaces.size).toBe(0)
    expect(retry!.media.size).toBe(1)
    expect(retry!.attempts).toBe(1)

    const alwaysFailing = { execute: async () => {
      throw new Error('down')
    } }
    collector.restore([retry!])
    await flushBatches(collector, collector.drain(), 'sqlite', alwaysFailing)
    const third = await flushBatches(collector, collector.drain(), 'sqlite', alwaysFailing)
    expect(third.dropped).toBe(1)
    expect(collector.drain()).toEqual([])
  })

  it('tables et clés', () => {
    expect(SPACE_USAGE.keys).toEqual(['space', 'bucket', 'period'])
    expect(MEDIA_USAGE.keys).toEqual(['mediaId', 'space', 'bucket', 'period'])
    expect(USAGE_BREAKDOWN.counters).toEqual(['requests', 'bytes'])
    const collector = filledCollector()
    expect(batchSteps(collector.drain()[0]!).map(step => step.kind)).toEqual(['rows', 'rows', 'rows', 'served'])
  })
})

describe('maintenance et réglages', () => {
  it('bornes du cumul et de la rétention', () => {
    const calendar = createAnalyticsCalendar('UTC')
    const cutoffs = maintenanceCutoffs(Date.UTC(2026, 11, 21, 10), calendar.dayKey, 395)
    expect(cutoffs).toEqual({ dayCutoff: 20260922, hourCutoff: 2026121910, monthCutoff: 202511 })
  })

  it('variables', () => {
    const warnings: string[] = []
    expect(resolveAnalyticsSettings(undefined)).toEqual({ enabled: true, retentionDays: 395, timeZone: 'UTC', geoipDb: '' })
    expect(resolveAnalyticsSettings({ enabled: 'off', retentionDays: '60', timezone: 'Europe/Paris', geoipDb: ' ./data/geo.mmdb ' })).toEqual({ enabled: false, retentionDays: 60, timeZone: 'Europe/Paris', geoipDb: './data/geo.mmdb' })
    expect(resolveAnalyticsSettings({ enabled: false, retentionDays: 5000, timezone: 'Nowhere/City' }, message => warnings.push(message)))
      .toEqual({ enabled: false, retentionDays: 395, timeZone: 'UTC', geoipDb: '' })
    expect(warnings).toHaveLength(2)
  })
})

describe('lecture', () => {
  const paris = createAnalyticsCalendar('Europe/Paris').dayKey
  // 21 décembre 2026, 23 h 30 UTC : déjà le 22 à Paris.
  const now = Date.UTC(2026, 11, 21, 23, 30)

  it('24 h : 24 heures UTC, détail sur hier et aujourd\'hui (fuseau)', () => {
    const range = statsRange('24h', now, paris)
    expect(range.interval).toBe('hour')
    expect(range.keys).toHaveLength(24)
    expect(range.keys[0]).toBe(2026122100)
    expect(range.keys.at(-1)).toBe(2026122123)
    expect(range.days).toEqual({ from: 20261221, to: 20261222 })
    expect(range.months).toBeNull()
  })

  it('7, 30 et 90 jours : jours du fuseau, aujourd\'hui compris', () => {
    const week = statsRange('7d', now, paris)
    expect(week.interval).toBe('day')
    expect(week.keys).toEqual([20261216, 20261217, 20261218, 20261219, 20261220, 20261221, 20261222])
    expect(week.days).toEqual({ from: 20261216, to: 20261222 })
    const quarter = statsRange('90d', now, paris)
    expect(quarter.keys).toHaveLength(90)
    expect(quarter.keys[0]).toBe(addDays(20261222, -89))
  })

  it('12 mois : mois cumulés plus jours du premier mois à aujourd\'hui', () => {
    const range = statsRange('12m', now, paris)
    expect(range.interval).toBe('month')
    expect(range.keys[0]).toBe(202601)
    expect(range.keys.at(-1)).toBe(202612)
    expect(range.months).toEqual({ from: 202601, to: 202612 })
    expect(range.days).toEqual({ from: 20260101, to: 20261222 })
    expect(statsRange('12m', Date.UTC(2026, 2, 3, 12), paris).keys[0]).toBe(addMonths(202603, -11))
  })

  it('paramètres des routes de lecture', () => {
    expect(statsQuerySchema.parse({})).toEqual({ space: 'all', period: '30d' })
    expect(statsQuerySchema.parse({ space: 'abc_123-x', period: '12m' })).toEqual({ space: 'abc_123-x', period: '12m' })
    expect(statsQuerySchema.parse({ space: '../x', period: '1y' })).toEqual({ space: 'all', period: '30d' })
    expect(statsMediaQuerySchema.parse({ sort: 'name' }).sort).toBe('requests')
    expect(statsMediaQuerySchema.parse({ kind: 'VIDEO' }).kind).toBe('VIDEO')
    expect(statsMediaQuerySchema.parse({ kind: 'OTHER' }).kind).toBeUndefined()
    expect(statsRecentQuerySchema.parse({ ids: 'a, b,,a' }).ids).toEqual(['a', 'b'])
    expect(statsRecentQuerySchema.parse({ ids: Array.from({ length: 150 }, (_, i) => `m${i}`).join(',') }).ids).toHaveLength(100)
  })

  it('effacement : une date valable ou tout, jamais les deux', () => {
    expect(parseDayIso('2026-12-21')).toBe(20261221)
    expect(parseDayIso('2026-02-30')).toBeNull()
    expect(parseDayIso('21/12/2026')).toBeNull()
    expect(purgeBounds(20261221)).toEqual({ day: 20261221, hour: 2026122100, month: 202612 })
    expect(analyticsPurgeQuerySchema.safeParse({ before: '2026-12-21' }).success).toBe(true)
    expect(analyticsPurgeQuerySchema.safeParse({ all: 'true' }).success).toBe(true)
    expect(analyticsPurgeQuerySchema.safeParse({ all: 'true', before: '2026-12-21' }).success).toBe(false)
    expect(analyticsPurgeQuerySchema.safeParse({}).success).toBe(false)
    expect(analyticsPurgeQuerySchema.safeParse({ before: '2026-13-01' }).success).toBe(false)
  })

  it('filtre de diffusion de la liste des médias', () => {
    expect(mediaListQuerySchema.parse({ served: 'never' }).served).toBe('never')
    expect(mediaListQuerySchema.parse({ served: 'dormant' }).served).toBe('dormant')
    expect(mediaListQuerySchema.parse({ served: 'autre' }).served).toBeUndefined()
  })
})

describe('espaces des statistiques par rôle', () => {
  type ProjectRow = { id: string, name: string, archivedAt: Date | null, members: { role: string }[] }
  const rows: ProjectRow[] = [
    { id: 'p1', name: 'Alpha', archivedAt: null, members: [{ role: 'EDITOR' }] },
    { id: 'p2', name: 'Beta', archivedAt: new Date('2026-01-01'), members: [{ role: 'OWNER' }] },
    { id: 'p3', name: 'Gamma', archivedAt: null, members: [] },
  ]

  function stubDatabase(found: (where: Record<string, unknown>) => ProjectRow[]) {
    const findMany = vi.fn(async ({ where }: { where: Record<string, unknown> }) => found(where))
    vi.stubGlobal('usePrisma', async () => ({ project: { findMany } }))
    vi.stubGlobal('createError', (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input))
    return findMany
  }
  const memberOf = (where: Record<string, unknown>) => ('members' in where ? rows.filter(row => row.members.length > 0) : rows)

  afterEach(() => vi.unstubAllGlobals())

  it('ADMIN : tous les projets (archivés compris), « Tous » sans filtre', async () => {
    const findMany = stubDatabase(memberOf)
    const spaces = await listStatsSpaces({ id: 'admin', role: 'ADMIN' })
    expect(findMany.mock.calls[0]![0].where).toEqual({})
    expect(spaces).toEqual({ all: true, library: true, projects: [{ id: 'p1', name: 'Alpha', archived: false }, { id: 'p2', name: 'Beta', archived: true }, { id: 'p3', name: 'Gamma', archived: false }] })
    expect(await resolveStatsScope({ id: 'admin', role: 'ADMIN' }, 'all')).toBeNull()
    expect(await resolveStatsScope({ id: 'admin', role: 'ADMIN' }, 'p3')).toEqual(['project:p3'])
  })

  it.each(['MANAGER', 'DEVELOPER', 'EDITOR'] as const)('%s : bibliothèque et projets dont il est membre, « Tous » limité à eux', async (role) => {
    const findMany = stubDatabase(memberOf)
    const user = { id: 'u1', role }
    const spaces = await listStatsSpaces(user)
    expect(findMany.mock.calls[0]![0].where).toEqual({ members: { some: { userId: 'u1' } } })
    expect(spaces.library).toBe(true)
    expect(spaces.projects.map(project => project.id)).toEqual(['p1', 'p2'])
    expect(await resolveStatsScope(user, 'all')).toEqual(['library', 'project:p1', 'project:p2'])
    expect(await resolveStatsScope(user, 'library')).toEqual(['library'])
    await expect(resolveStatsScope(user, 'p3')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('un seul espace lisible : pas de vue « Tous »', async () => {
    stubDatabase(() => [])
    expect(await listStatsSpaces({ id: 'u2', role: 'EDITOR' })).toEqual({ all: false, library: true, projects: [] })
  })

  it('tableau de bord : chaque alerte ne lit que ses espaces, seuil des liens expirés', async () => {
    vi.stubGlobal('useRuntimeConfig', () => ({ analytics: { enabled: 'on', timezone: 'Europe/Paris' } }))
    const aggregate = vi.fn(async () => ({ _sum: { requests: 12n, bytes: 3000n, savedBytes: 1000n, streamStarts: 2n } }))
    const spaceGroupBy = vi.fn(async () => [{ space: 'library', _sum: { trashed: 4n } }])
    const breakdownGroupBy = vi.fn(async () => [{ space: 'project:p1', _sum: { requests: 101n } }, { space: 'project:p2', _sum: { requests: 100n } }])
    vi.stubGlobal('usePrisma', async () => ({ spaceUsage: { aggregate, groupBy: spaceGroupBy }, usageBreakdown: { groupBy: breakdownGroupBy } }))
    const now = Date.UTC(2026, 11, 21, 12)
    const result = await readDashboardDelivery({ read: ['library', 'project:p1'], delete: ['library'], credentials: ['project:p1', 'project:p2'] }, now)
    expect(aggregate.mock.calls[0]![0].where).toMatchObject({ space: { in: ['library', 'project:p1'] }, bucket: 'day', period: { gte: 20261122, lte: 20261221 } })
    expect(spaceGroupBy.mock.calls[0]![0].where).toMatchObject({ space: { in: ['library'] }, period: { gte: 20261215, lte: 20261221 }, trashed: { gt: 0 } })
    expect(breakdownGroupBy.mock.calls[0]![0].where).toMatchObject({ space: { in: ['project:p1', 'project:p2'] }, period: { gte: 20261220, lte: 20261221 }, dimension: 'error', value: 'SIGNATURE_EXPIRED' })
    expect(result).toEqual({
      delivery: { requests: 12, bytes: 3000, savedBytes: 1000, streamStarts: 2 },
      trashRequested: [{ space: 'library', count: 4 }],
      expiredLinks: [{ space: 'project:p1', count: 101 }],
    })

    // Aucun espace supprimable ni identifiant géré (éditeur) : ces requêtes ne partent pas.
    aggregate.mockClear()
    spaceGroupBy.mockClear()
    breakdownGroupBy.mockClear()
    const editor = await readDashboardDelivery({ read: ['library'], delete: [], credentials: [] }, now)
    expect(spaceGroupBy).not.toHaveBeenCalled()
    expect(breakdownGroupBy).not.toHaveBeenCalled()
    expect(editor).toMatchObject({ trashRequested: [], expiredLinks: [] })
  })
})
