import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_COUNTERS, COUNTRY_UNKNOWN, dayIso, MEDIA_COUNTERS, monthOfDay, SPACE_COUNTERS, type MediaTotals, type SpaceTotals } from '#shared/utils/analytics'
import { statsExportQuerySchema, statsReportSchema } from '#shared/schemas/analytics'
import { buildDemoStats, type DemoMedia, type DemoStats, type DemoStatsInput } from '../cli/lib/demo-stats'
import { createAnalyticsCalendar } from '../server/lib/analytics/calendar'
import { emptyMediaTotals, emptySpaceTotals } from '../server/lib/analytics/collector'
import { buildStatsExport, exportFileName, spreadsheetCsv, spreadsheetField } from '../server/lib/analytics/export'
import { monthRange, statsRange } from '../server/lib/analytics/read'
import { lastClosedMonth, REPORT_MAX_ATTEMPTS, sendDueStatsReports, type StatsReport } from '../server/lib/analytics/report'
import { changeLabel, statsReportMail } from '../server/lib/mail/stats-report'
import { sendMail } from '../server/lib/mail/transport'

vi.mock('../server/lib/mail/transport', () => ({ mailEnabled: vi.fn(() => true), sendMail: vi.fn(async () => {}) }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('export CSV', () => {
  it('séparateur selon la langue, guillemets, BOM et CRLF', () => {
    expect(spreadsheetCsv([['a', 'b;c'], [1, null]], 'fr')).toBe('\uFEFFa;"b;c"\r\n1;\r\n')
    expect(spreadsheetCsv([['a', 'b;c'], ['x,y', 'dit "oui"']], 'en')).toBe('\uFEFFa,b;c\r\n"x,y","dit ""oui"""\r\n')
    expect(spreadsheetField('deux\nlignes', ';')).toBe('"deux\nlignes"')
  })

  it('neutralise les formules des textes, pas les nombres', () => {
    expect(spreadsheetField('=HYPERLINK("https://example.com")', ';')).toBe('"\'=HYPERLINK(""https://example.com"")"')
    for (const text of ['+1', '-1', '@SUM(A1)', '\t=1']) expect(spreadsheetField(text, ';').replace(/^"/, '')).toMatch(/^'/)
    expect(spreadsheetField(-1, ';')).toBe('-1')
  })

  it('paramètres et nom du fichier', () => {
    expect(statsExportQuerySchema.parse({ space: 'library', content: 'media', lang: 'en' })).toMatchObject({ space: 'library', content: 'media', sort: 'requests', lang: 'en' })
    expect(statsExportQuerySchema.parse({ content: 'nope', lang: 'de' })).toMatchObject({ content: 'series', lang: 'fr' })
    expect(exportFileName('cm"x/1', 'series', '30d')).toBe('surge-media-statistics-cmx1-series-30d.csv')
  })

  it('médias : titre masqué quand le média a quitté les espaces lus', async () => {
    const totals = { requests: 5, bytes: 10 }
    vi.stubGlobal('usePrisma', async () => ({
      mediaUsage: { groupBy: async () => [{ mediaId: 'm1', _sum: totals }, { mediaId: 'm2', _sum: totals }] },
      media: { findMany: async () => [
        { id: 'm1', title: '=1+1', originalName: 'a.jpg', kind: 'IMAGE', projectId: 'p1' },
        { id: 'm2', title: 'Secret', originalName: 'b.jpg', kind: 'IMAGE', projectId: 'p2' },
      ] },
    }))
    const range = statsRange('7d', Date.UTC(2026, 11, 22), createAnalyticsCalendar('UTC').dayKey)
    const csv = await buildStatsExport(['project:p1'], range, { content: 'media', sort: 'requests', locale: 'fr' })
    const [head, first, second] = csv.slice(1).split('\r\n')
    expect(head).toBe(['mediaId', 'title', 'fileName', 'kind', 'space', ...MEDIA_COUNTERS].join(';'))
    expect(first).toMatch(/^m1;'=1\+1;a\.jpg;image;p1;5;/)
    expect(second).toMatch(/^m2;;;;;5;/)
    expect(csv).not.toContain('Secret')
  })
})

describe('rapport mensuel', () => {
  const report: StatsReport = {
    month: 202611,
    totals: { ...emptySpaceTotals(), requests: 1200, bytes: 3_145_728, views: 12 },
    previous: { ...emptySpaceTotals(), requests: 1000 },
    spaces: [{ name: null, requests: 700, bytes: 1024 }, { name: 'Site <b>', requests: 500, bytes: 2048 }],
    media: [{ id: 'm1', title: 'Affiche\nd\'été', requests: 300 }],
  }
  const site = 'https://media.example.com'

  it('dernier mois clos, une heure après minuit dans le fuseau des statistiques', () => {
    const paris = createAnalyticsCalendar('Europe/Paris').dayKey
    // Minuit à Paris le 1er janvier = 23 h UTC la veille.
    expect(lastClosedMonth(Date.UTC(2026, 11, 31, 23, 30), paris)).toBe(202611)
    expect(lastClosedMonth(Date.UTC(2027, 0, 1, 0, 0), paris)).toBe(202612)
    expect(lastClosedMonth(Date.UTC(2026, 11, 22), paris)).toBe(202611)
  })

  it('bornes d\'un mois', () => {
    expect(monthRange(202602)).toMatchObject({ months: { from: 202602, to: 202602 }, days: { from: 20260201, to: 20260231 } })
  })

  it('évolution', () => {
    expect(changeLabel(1200, 1000, 'en')).toBe('+20%')
    expect(changeLabel(500, 1000, 'en')).toBe('-50%')
    expect(changeLabel(1000, 1000, 'en')).toBe('0%')
    expect(changeLabel(5, 0, 'en')).toBeNull()
  })

  it('e-mail en français : totaux, évolution, espaces, médias, liens', () => {
    const mail = statsReportMail({ locale: 'fr', to: 'a@example.com', site, report })
    expect(mail.subject).toBe('SurgeMedia : statistiques de novembre 2026')
    expect(mail.text).toMatch(/Requêtes servies : 1\s200 \(\+20\s%\)/)
    expect(mail.text).toContain('Vues : 12 (—)')
    expect(mail.text).not.toContain('Lectures :')
    expect(mail.text).toContain('Bibliothèque de l\'organisation : 700')
    expect(mail.text).toContain('- Affiche d\'été : 300')
    expect(mail.text).toContain(`${site}/admin/stats`)
    expect(mail.text).toContain(`${site}/admin/account`)
    expect(mail.html).toContain('Site &lt;b&gt;')
    expect(mail.html).toContain(`href="${site}/admin/media/m1"`)
    for (const content of [mail.subject, mail.text, mail.html]) expect(content).not.toMatch(/\{\w+\}|undefined|NaN/)
  })

  it('e-mail en anglais, sans adresse connue ni trafic : ni lien ni tableau vide', () => {
    const empty: StatsReport = { month: 202611, totals: emptySpaceTotals(), previous: emptySpaceTotals(), spaces: [], media: [] }
    const mail = statsReportMail({ locale: 'en', to: 'a@example.com', site: '', report: empty })
    expect(mail.subject).toBe('SurgeMedia: statistics for November 2026')
    expect(mail.text).toContain('- Requests served: 0 (—)')
    expect(mail.html).not.toContain('<a ')
    expect(mail.html).not.toContain('Most served')
  })

  it('schéma de l\'abonnement', () => {
    expect(statsReportSchema.safeParse({ enabled: true, locale: 'fr' }).success).toBe(true)
    expect(statsReportSchema.safeParse({ enabled: true, locale: 'de' }).success).toBe(false)
    expect(statsReportSchema.safeParse({ locale: 'fr' }).success).toBe(false)
  })

  describe('envoi', () => {
    const now = Date.UTC(2026, 11, 22)
    let row: { userId: string, locale: string, lastMonth: number, failures: number }

    beforeEach(() => {
      row = { userId: 'u1', locale: 'fr', lastMonth: 202610, failures: 0 }
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.stubGlobal('useRuntimeConfig', () => ({ analytics: { enabled: true, timezone: 'UTC' }, siteUrl: site }))
      vi.stubGlobal('usePrisma', async () => ({
        project: { findMany: async () => [] },
        media: { findMany: async () => [] },
        spaceUsage: { groupBy: async () => [] },
        mediaUsage: { groupBy: async () => [] },
        statsReportSubscription: {
          findMany: async ({ where }: { where: { lastMonth: { lt: number } } }) =>
            row.lastMonth < where.lastMonth.lt ? [{ ...row, user: { id: 'u1', role: 'ADMIN', email: 'admin@example.com' } }] : [],
          updateMany: async ({ where, data }: { where: { lastMonth?: number }, data: Partial<typeof row> }) => {
            if (where.lastMonth !== undefined && where.lastMonth !== row.lastMonth) return { count: 0 }
            Object.assign(row, data)
            return { count: 1 }
          },
        },
      }))
    })

    it('une fois par mois', async () => {
      expect(await sendDueStatsReports(now)).toEqual({ sent: 1, failed: 0 })
      expect(row).toMatchObject({ lastMonth: 202611, failures: 0 })
      expect(await sendDueStatsReports(now)).toEqual({ sent: 0, failed: 0 })
      expect(vi.mocked(sendMail)).toHaveBeenCalledTimes(1)
      expect(vi.mocked(sendMail).mock.calls[0]![1]).toMatchObject({ to: 'admin@example.com', subject: 'SurgeMedia : statistiques de novembre 2026' })
    })

    it('échec : nouvel essai, puis abandon jusqu\'au mois suivant', async () => {
      vi.mocked(sendMail).mockRejectedValue(new Error('smtp down'))
      for (let attempt = 1; attempt < REPORT_MAX_ATTEMPTS; attempt++) {
        expect(await sendDueStatsReports(now)).toEqual({ sent: 0, failed: 1 })
        expect(row).toMatchObject({ lastMonth: 202610, failures: attempt })
      }
      await sendDueStatsReports(now)
      expect(row).toMatchObject({ lastMonth: 202611, failures: 0 })
      expect(await sendDueStatsReports(now)).toEqual({ sent: 0, failed: 0 })
      vi.mocked(sendMail).mockResolvedValue(undefined)
      expect(await sendDueStatsReports(Date.UTC(2027, 0, 2))).toEqual({ sent: 1, failed: 0 })
    })
  })
})

describe('historique simulé de la démo', () => {
  const now = Date.UTC(2026, 11, 22, 14, 20)
  const kinds: DemoMedia['kind'][] = ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT']
  const input: DemoStatsInput = {
    now,
    timeZone: 'Europe/Paris',
    media: Array.from({ length: 40 }, (_, index) => ({ id: `media${index}`, projectId: index % 3 ? `p${index % 3}` : null, kind: kinds[index % 4]!, size: 2_000_000 + index, duration: index % 4 === 1 || index % 4 === 2 ? 42.5 : null, private: index % 5 === 0, streaming: index % 8 === 1 })),
    credentials: [{ id: 'k1', type: 'secret', projectId: 'p1' }, { id: 'k2', type: 'publishable', projectId: 'p2' }],
    presets: ['thumb', 'hero'],
  }
  let stats: DemoStats
  beforeEach(() => {
    stats ??= buildDemoStats(input)
  })

  const media = () => stats.mediaUsage.map(([mediaId, space, bucket, period, ...values]) => ({ mediaId, space, bucket, period: Number(period), totals: Object.fromEntries(MEDIA_COUNTERS.map((counter, index) => [counter, Number(values[index])])) as MediaTotals }))
  const spaces = () => stats.spaceUsage.map(([space, bucket, period, ...values]) => ({ space, bucket, period: Number(period), totals: Object.fromEntries(SPACE_COUNTERS.map((counter, index) => [counter, Number(values[index])])) as SpaceTotals }))

  it('déterministe : mêmes chiffres pour le même instant', () => {
    expect(buildDemoStats(input)).toEqual(stats)
  })

  it('90 jours, mois précédents jusqu\'à un an, 48 heures ; rien dans le futur', () => {
    const periods = (bucket: string) => [...new Set(spaces().filter(row => row.bucket === bucket).map(row => row.period))].sort((a, b) => a - b)
    const days = periods('day')
    expect(days.at(-1)).toBe(20261222)
    expect(days[0]).toBe(20260923)
    expect(days).toHaveLength(91)
    const months = periods('month')
    expect(months.at(-1)).toBe(202609)
    expect(months[0]).toBe(202512)
    expect(periods('hour').at(-1)).toBe(2026122214)
    expect(periods('hour')).toHaveLength(48)
    // Aucun mois cumulé au-delà du premier jour gardé : rien n'est compté deux fois.
    expect(months.every(month => month <= monthOfDay(days[0]!))).toBe(true)
    expect(dayIso(days[0]!)).toBe('2026-09-23')
  })

  it('espaces = somme de leurs médias ; valeurs entières et positives', () => {
    const totals = emptyMediaTotals()
    for (const row of media()) if (row.space === 'project:p1' && row.bucket === 'day' && row.period === 20261215) for (const counter of MEDIA_COUNTERS) totals[counter] += row.totals[counter]
    const space = spaces().find(row => row.space === 'project:p1' && row.bucket === 'day' && row.period === 20261215)!
    for (const counter of ['requests', 'bytes', 'views', 'plays', 'completions'] as const) expect(space.totals[counter]).toBe(totals[counter])
    expect(space.totals.requests).toBeGreaterThan(0)
    for (const rows of [stats.spaceUsage, stats.mediaUsage, stats.usageBreakdown, stats.apiUsage]) {
      for (const value of rows.flat()) if (typeof value === 'number') expect(Number.isSafeInteger(value) && value >= 0).toBe(true)
    }
  })

  it('lectures cohérentes : 25 % ≥ 50 % ≥ 75 % ≥ fin ; images sans lecture', () => {
    const images = new Set(input.media.filter(item => item.kind === 'IMAGE' || item.kind === 'DOCUMENT').map(item => item.id))
    for (const { mediaId, totals } of media()) {
      expect(totals.plays >= totals.q25 && totals.q25 >= totals.q50 && totals.q50 >= totals.q75 && totals.q75 >= totals.completions).toBe(true)
      if (images.has(String(mediaId))) expect(totals.plays).toBe(0)
    }
  })

  it('répartitions : même total que les requêtes ; pays et domaines de documentation', () => {
    for (const dimension of ['format', 'target', 'referrer', 'country', 'client']) {
      const sum = stats.usageBreakdown.filter(row => row[0] === 'library' && row[2] === 20261215 && row[3] === dimension).reduce((total, row) => total + Number(row[5]), 0)
      expect(sum).toBe(spaces().find(row => row.space === 'library' && row.bucket === 'day' && row.period === 20261215)!.totals.requests)
    }
    const values = (dimension: string) => new Set(stats.usageBreakdown.filter(row => row[3] === dimension).map(row => String(row[4])))
    expect(values('country')).toContain(COUNTRY_UNKNOWN)
    for (const host of values('referrer')) expect(host).toMatch(/^\(|\.example\.(com|org|net)$/)
    expect(values('preset')).toEqual(new Set(['thumb', 'hero']))
  })

  it('vidéos : affiches et listes HLS légères, octets conservés, streaming seulement si la vidéo est préparée', () => {
    const rows = (result: DemoStats, dimension: string) => {
      const values: Record<string, { requests: number, bytes: number }> = {}
      for (const [, bucket, , name, value, requests, bytes] of result.usageBreakdown) {
        if (bucket !== 'day' || name !== dimension) continue
        const row = values[String(value)] ??= { requests: 0, bytes: 0 }
        row.requests += Number(requests)
        row.bytes += Number(bytes)
      }
      return values
    }
    const videos = (streaming: boolean) => buildDemoStats({ ...input, media: input.media.filter(item => item.kind === 'VIDEO').map(item => ({ ...item, size: 80_000_000, streaming })) })
    const total = (result: DemoStats, counter: 'bytes' | 'streamStarts') => result.spaceUsage.filter(row => row[1] === 'day').reduce((sum, row) => sum + Number(row[3 + SPACE_COUNTERS.indexOf(counter)]), 0)

    const adaptive = videos(true)
    const targets = rows(adaptive, 'target')
    expect(targets.poster!.bytes / targets.poster!.requests).toBeLessThanOrEqual(60_000)
    expect(targets.stream!.bytes / targets.stream!.requests).toBeGreaterThan(10_000_000)
    const formats = rows(adaptive, 'format')
    expect(formats.m3u8!.bytes / formats.m3u8!.requests).toBeLessThanOrEqual(2_000)
    for (const values of [targets, formats]) {
      const sum = Object.values(values).reduce((bytes, row) => bytes + row.bytes, 0)
      expect(Math.abs(sum - total(adaptive, 'bytes'))).toBeLessThan(5_000)
    }
    expect(total(adaptive, 'streamStarts')).toBeGreaterThan(0)

    const direct = videos(false)
    expect(total(direct, 'streamStarts')).toBe(0)
    expect(Object.keys(rows(direct, 'target')).sort()).toEqual(['poster', 'rendition'])
    expect(Object.keys(rows(direct, 'format')).sort()).toEqual(['avif', 'jpg', 'mp4'])
  })

  it('clés uniques, médias dormants, appels de l\'API', () => {
    const unique = (rows: unknown[][], size: number) => expect(new Set(rows.map(row => row.slice(0, size).join('|'))).size).toBe(rows.length)
    unique(stats.spaceUsage, 3)
    unique(stats.mediaUsage, 4)
    unique(stats.usageBreakdown, 5)
    unique(stats.apiUsage, 6)
    expect(stats.served.length).toBeGreaterThan(20)
    expect(stats.served.length).toBeLessThan(input.media.length)
    expect(stats.apiUsage.every(row => row.length === 6 + API_COUNTERS.length)).toBe(true)
    expect(new Set(stats.apiUsage.map(row => row[0]))).toEqual(new Set(['project:p1', 'project:p2']))
  })

  it('base vide : rien', () => {
    expect(buildDemoStats({ ...input, media: [], credentials: [] })).toEqual({ spaceUsage: [], mediaUsage: [], usageBreakdown: [], apiUsage: [], served: [] })
  })
})
