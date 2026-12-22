import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiSignalBodySchema } from '#shared/schemas/api-stats'
import { MEDIA_COUNTERS, SIGNAL_EVENT_COUNTERS, SIGNAL_EVENT_TYPES, SIGNAL_MAX_BODY_BYTES, SPACE_COUNTERS } from '#shared/utils/analytics'
import { createAnalyticsCalendar } from '../server/lib/analytics/calendar'
import { createAnalyticsCollector } from '../server/lib/analytics/collector'
import { flushBatches } from '../server/lib/analytics/flush'
import { parseAnalyticsPreferences } from '../server/lib/analytics/settings'
import type { SqlStatement } from '../server/lib/analytics/sql'

/** Signal des composants (architecture-analytics § 7, AN-3) : corps, doublons, bornes, contrôles de la route. */

const mocks = vi.hoisted(() => ({
  analytics: null as null | { collector: { add: ReturnType<typeof vi.fn> }, preferences: { componentSignal: boolean } },
  principal: null as null | { ok: boolean, principal?: { type: string, credential: { id: string, projectId: string | null }, delegated: null } },
  project: null as null | { id: string, archived: boolean, componentSignal: boolean },
  scopes: ['project:read'] as string[],
  guard: null as null | string,
}))
vi.mock('../server/lib/analytics/service', () => ({ useAnalytics: () => mocks.analytics }))
vi.mock('../server/lib/access/principal', () => ({
  resolvePrincipal: vi.fn(async () => mocks.principal ?? { ok: false, code: 'TOKEN_INVALID' }),
  principalProjectScopes: vi.fn(async () => mocks.scopes),
  browserGuard: vi.fn(async () => mocks.guard),
}))
vi.mock('../server/lib/projects/state', () => ({ getProjectState: vi.fn(async () => mocks.project) }))

const { createSignalDeduper, parseSignalBody, receiveSignal, SIGNAL_WATCH_CAP_WITHOUT_DURATION, tallySignal } = await import('../server/lib/analytics/signal')
const { resolvePrincipal } = await import('../server/lib/access/principal')

const IMAGE = { kind: 'IMAGE', duration: null }
const VIDEO = { kind: 'VIDEO', duration: 61.2 }

describe('corps d\'un lot', () => {
  it('illisible : pas du JSON, pas un objet, sans `events`', () => {
    expect(parseSignalBody('')).toBeNull()
    expect(parseSignalBody('{')).toBeNull()
    expect(parseSignalBody('[]')).toBeNull()
    expect(parseSignalBody('"texte"')).toBeNull()
    expect(parseSignalBody('{"key":"sm_pk_x"}')).toBeNull()
    expect(parseSignalBody('{"events":{}}')).toBeNull()
  })

  it('événements invalides écartés un à un, 100 au plus', () => {
    const events = [
      { type: 'view', mediaId: 'm1' },
      { type: 'clic', mediaId: 'm1' },
      { type: 'view' },
      { type: 'watch', mediaId: 'm1', seconds: 1.5 },
      { type: 'watch', mediaId: 'm1', seconds: 12 },
      'view',
    ]
    expect(parseSignalBody(JSON.stringify({ key: 'sm_pk_x', events }))).toEqual({
      credential: 'sm_pk_x',
      sampleRate: 1,
      events: [{ type: 'view', mediaId: 'm1' }, { type: 'watch', mediaId: 'm1', seconds: 12 }],
    })
    const many = Array.from({ length: 150 }, () => ({ type: 'view', mediaId: 'm1' }))
    expect(parseSignalBody(JSON.stringify({ events: many }))!.events).toHaveLength(100)
  })

  it('identifiant : `key`, sinon `token` ; échantillonnage ramené entre 0,01 et 1', () => {
    expect(parseSignalBody('{"token":"sm_dt_x","events":[]}')!.credential).toBe('sm_dt_x')
    expect(parseSignalBody('{"key":"","token":"sm_dt_x","events":[]}')!.credential).toBe('sm_dt_x')
    expect(parseSignalBody('{"events":[]}')!.credential).toBeNull()
    expect(parseSignalBody('{"sampleRate":0.1,"events":[]}')!.sampleRate).toBe(0.1)
    expect(parseSignalBody('{"sampleRate":0,"events":[]}')!.sampleRate).toBe(0.01)
    expect(parseSignalBody('{"sampleRate":4,"events":[]}')!.sampleRate).toBe(1)
    expect(parseSignalBody('{"sampleRate":"0.5","events":[]}')!.sampleRate).toBe(1)
  })

  it('schéma documenté : types, bornes', () => {
    expect(SIGNAL_EVENT_TYPES.every(type => type in SIGNAL_EVENT_COUNTERS)).toBe(true)
    expect(apiSignalBodySchema.safeParse({ key: 'sm_pk_x', sampleRate: 0.5, events: [{ type: 'q25', mediaId: 'm1' }] }).success).toBe(true)
    expect(apiSignalBodySchema.safeParse({ events: [{ type: 'watch', mediaId: 'm1', seconds: 0 }] }).success).toBe(false)
  })
})

describe('doublons', () => {
  it('une fois par adresse, média et événement pendant 30 min', () => {
    let now = 0
    const deduper = createSignalDeduper({ now: () => now })
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(true)
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(false)
    expect(deduper.first('203.0.113.2', 'm1', 'view')).toBe(true)
    expect(deduper.first('203.0.113.1', 'm2', 'view')).toBe(true)
    expect(deduper.first('203.0.113.1', 'm1', 'play')).toBe(true)
    now += 29 * 60_000
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(false)
    now += 2 * 60_000
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(true)
  })

  it('nouveau sel toutes les 24 h : les anciennes empreintes sont oubliées', () => {
    let now = 0
    const deduper = createSignalDeduper({ now: () => now, ttlMs: 48 * 3_600_000 })
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(true)
    now += 23 * 3_600_000
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(false)
    now += 2 * 3_600_000
    expect(deduper.first('203.0.113.1', 'm1', 'view')).toBe(true)
  })

  it('temps lu : total d\'une séance borné, séance close après 30 min sans envoi', () => {
    let now = 0
    const deduper = createSignalDeduper({ now: () => now })
    expect(deduper.watch('203.0.113.1', 'm1', 40, 62)).toBe(40)
    now += 25 * 60_000
    expect(deduper.watch('203.0.113.1', 'm1', 40, 62)).toBe(22)
    now += 25 * 60_000
    expect(deduper.watch('203.0.113.1', 'm1', 10, 62)).toBe(0)
    now += 31 * 60_000
    expect(deduper.watch('203.0.113.1', 'm1', 10, 62)).toBe(10)
  })
})

describe('décompte d\'un lot', () => {
  const ip = '203.0.113.1'

  it('médias inconnus ignorés ; lectures pour une vidéo ou un son seulement', () => {
    const media = new Map([['img', IMAGE], ['vid', VIDEO]])
    const tally = tallySignal([
      { type: 'view', mediaId: 'img' },
      { type: 'play', mediaId: 'img' },
      { type: 'view', mediaId: 'inconnu' },
      { type: 'view', mediaId: 'vid' },
      { type: 'view', mediaId: 'vid' },
      { type: 'play', mediaId: 'vid' },
      { type: 'q25', mediaId: 'vid' },
      { type: 'complete', mediaId: 'vid' },
      { type: 'error', mediaId: 'vid' },
    ], media, createSignalDeduper(), ip, 1)
    expect([...tally.keys()]).toEqual(['img', 'vid'])
    expect(tally.get('img')).toEqual({ views: 1 })
    expect(tally.get('vid')).toEqual({ views: 1, plays: 1, q25: 1, completions: 1, playbackErrors: 1 })
  })

  it('temps lu borné par la durée (arrondie au-dessus), 30 min sans durée connue', () => {
    const media = new Map([['vid', VIDEO], ['son', { kind: 'AUDIO', duration: null }]])
    const deduper = createSignalDeduper()
    const tally = tallySignal([
      { type: 'watch', mediaId: 'vid', seconds: 50 },
      { type: 'watch', mediaId: 'vid', seconds: 50 },
      { type: 'watch', mediaId: 'son', seconds: 3000 },
    ], media, deduper, ip, 1)
    expect(tally.get('vid')).toEqual({ watchSeconds: 62 })
    expect(tally.get('son')).toEqual({ watchSeconds: SIGNAL_WATCH_CAP_WITHOUT_DURATION })
  })

  it('échantillonnage : × 1 / sampleRate, arrondi', () => {
    const media = new Map([['vid', VIDEO]])
    const tally = tallySignal([
      { type: 'view', mediaId: 'vid' },
      { type: 'watch', mediaId: 'vid', seconds: 7 },
    ], media, createSignalDeduper(), ip, 0.3)
    expect(tally.get('vid')).toEqual({ views: 3, watchSeconds: 23 })
  })
})

describe('compteurs du signal', () => {
  const calendar = createAnalyticsCalendar('UTC')
  const now = Date.UTC(2026, 11, 22, 10, 5)

  it('espace : vues, lectures, fins, temps ; quartiles et erreurs par média seulement', () => {
    const collector = createAnalyticsCollector(calendar, () => now)
    collector.add('project:p1', 'm1', { views: 2, plays: 1, q25: 1, q50: 1, completions: 1, watchSeconds: 30, playbackErrors: 1 })
    const [batch] = collector.drain()
    const space = batch!.spaces.get('project:p1')!
    expect(space).toMatchObject({ views: 2, plays: 1, completions: 1, watchSeconds: 30, requests: 0 })
    expect(space).not.toHaveProperty('q25')
    expect(space).not.toHaveProperty('playbackErrors')
    expect(batch!.media.get('m1|project:p1')).toMatchObject({ views: 2, q25: 1, q50: 1, playbackErrors: 1 })
    expect(batch!.served.size).toBe(0)
  })

  it('écrits avec les autres compteurs, dans l\'ordre des colonnes', async () => {
    const collector = createAnalyticsCollector(calendar, () => now)
    collector.add('project:p1', 'm1', { views: 3, watchSeconds: 12 })
    const statements: SqlStatement[] = []
    await flushBatches(collector, collector.drain(), 'sqlite', { execute: async (statement) => {
      statements.push(statement)
    } })
    const space = statements[0]!
    expect(space.sql).toContain('"views", "plays", "completions", "watchSeconds"')
    expect(space.params.slice(3, 3 + SPACE_COUNTERS.length)).toEqual(SPACE_COUNTERS.map(counter => ({ views: 3, watchSeconds: 12 } as Record<string, number>)[counter] ?? 0))
    expect(statements[1]!.params).toHaveLength(4 + MEDIA_COUNTERS.length)
  })

  it('réglage : signal accepté par défaut', () => {
    expect(parseAnalyticsPreferences(null)).toEqual({ referrers: true, componentSignal: true })
    expect(parseAnalyticsPreferences({ referrers: false, componentSignal: false })).toEqual({ referrers: false, componentSignal: false })
    expect(parseAnalyticsPreferences({ componentSignal: 'non' }).componentSignal).toBe(true)
  })
})

describe('route du signal', () => {
  interface Request {
    headers: Record<string, string>
    body: string
    ip?: string
  }
  const media = [
    { id: 'img', projectId: 'p1', kind: 'IMAGE', duration: null },
    { id: 'vid', projectId: 'p1', kind: 'VIDEO', duration: 60 },
    { id: 'autre', projectId: 'p2', kind: 'IMAGE', duration: null },
  ]
  let findMany: ReturnType<typeof vi.fn>
  let request: Request
  let counter = 0

  function send(body: unknown, headers: Record<string, string> = {}, ip?: string) {
    request = { headers: { origin: 'https://site.example', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body), ip }
    return receiveSignal({ context: {} } as H3Event, 'p1')
  }

  beforeEach(() => {
    // Adresse propre à chaque essai : les doublons et le débit du module ne débordent pas d'un essai à l'autre.
    counter++
    mocks.analytics = { collector: { add: vi.fn() }, preferences: { componentSignal: true } }
    mocks.principal = { ok: true, principal: { type: 'publishable', credential: { id: `k${counter}`, projectId: 'p1' }, delegated: null } }
    mocks.project = { id: 'p1', archived: false, componentSignal: true }
    mocks.scopes = ['project:read']
    mocks.guard = null
    findMany = vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => media.filter(item => where.id.in.includes(item.id)))
    vi.stubGlobal('usePrisma', async () => ({ media: { findMany } }))
    vi.stubGlobal('getRequestHeader', (_event: H3Event, name: string) => request.headers[name])
    vi.stubGlobal('readRawBody', async () => Buffer.from(request.body))
    vi.stubGlobal('getRequestIP', () => request.ip ?? `198.51.100.${counter}`)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('compte les médias du projet, en une lecture groupée', async () => {
    await send({ key: 'sm_pk_x', events: [{ type: 'view', mediaId: 'img' }, { type: 'view', mediaId: 'autre' }, { type: 'play', mediaId: 'vid' }, { type: 'view', mediaId: 'img' }] })
    expect(findMany).toHaveBeenCalledTimes(1)
    const { add } = mocks.analytics!.collector
    expect(add.mock.calls).toEqual([['project:p1', 'img', { views: 1 }], ['project:p1', 'vid', { plays: 1 }]])
    expect(vi.mocked(resolvePrincipal)).toHaveBeenLastCalledWith('sm_pk_x')
  })

  it('corps illisible : 400 ; au-delà de 16 Kio : 413', async () => {
    await expect(send('pas du json')).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    await expect(send({ events: [] }, { 'content-length': String(SIGNAL_MAX_BODY_BYTES + 1) })).rejects.toMatchObject({ code: 'BODY_TOO_LARGE' })
    await expect(send(`{"events":[],"x":"${'a'.repeat(SIGNAL_MAX_BODY_BYTES)}"}`)).rejects.toMatchObject({ code: 'BODY_TOO_LARGE' })
  })

  it('jeton délégué par l\'en-tête Authorization (fetch keepalive)', async () => {
    await send({ events: [{ type: 'view', mediaId: 'img' }] }, { authorization: 'Bearer sm_dt_abc' })
    expect(vi.mocked(resolvePrincipal)).toHaveBeenLastCalledWith('sm_dt_abc')
    expect(mocks.analytics!.collector.add).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['statistiques coupées', () => { mocks.analytics = null }],
    ['signal refusé par l\'installation', () => { mocks.analytics!.preferences.componentSignal = false }],
    ['signal refusé par le projet', () => { mocks.project!.componentSignal = false }],
    ['projet archivé', () => { mocks.project!.archived = true }],
    ['projet inconnu', () => { mocks.project = null }],
    ['identifiant invalide', () => { mocks.principal = { ok: false } }],
    ['clé secrète', () => { mocks.principal!.principal!.type = 'secret' }],
    ['jeton personnel', () => { mocks.principal!.principal!.type = 'personal' }],
    ['identifiant d\'un autre projet', () => { mocks.scopes = [] }],
    ['origine non autorisée', () => { mocks.guard = 'ORIGIN_NOT_ALLOWED' }],
  ])('lot ignoré sans erreur : %s', async (_label, arrange) => {
    const add = mocks.analytics!.collector.add
    arrange()
    await expect(send({ key: 'sm_pk_x', events: [{ type: 'view', mediaId: 'img' }] })).resolves.toBeUndefined()
    expect(add).not.toHaveBeenCalled()
  })

  it('sans en-tête Origin : ignoré', async () => {
    await send({ key: 'sm_pk_x', events: [{ type: 'view', mediaId: 'img' }] }, { origin: undefined as unknown as string })
    expect(mocks.analytics!.collector.add).not.toHaveBeenCalled()
  })

  it('60 lots par minute par identifiant et adresse', async () => {
    const ip = '192.0.2.77'
    for (let index = 0; index < 60; index++) await send({ key: 'sm_pk_x', events: [{ type: 'watch', mediaId: 'vid', seconds: 1 }] }, {}, ip)
    expect(mocks.analytics!.collector.add).toHaveBeenCalledTimes(60)
    await send({ key: 'sm_pk_x', events: [{ type: 'watch', mediaId: 'vid', seconds: 1 }] }, {}, ip)
    expect(mocks.analytics!.collector.add).toHaveBeenCalledTimes(60)
  })
})
