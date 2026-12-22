import { describe, expect, it, vi } from 'vitest'
import { ANALYTICS_FLUSH_MS, type AnalyticsEnvironment, createSurgeAnalytics, DISABLED_ANALYTICS, playedSeconds, resolveAnalyticsOptions } from '../src/analytics'
import { createSurgeClient } from '../src/client'
import { type Credential, NO_CREDENTIAL, publishableCredential } from '../src/credentials'
import type { Project } from '../src/types'
import { project } from './fixtures'

/** Signal des composants (core 0.4.0) : file, envois, vues, lectures, refus du projet. */

/** Minuteries manuelles, observateur de visibilité et éléments simulés. */
function setup(overrides: { project?: Partial<Project> | Error, credential?: Credential, options?: object | boolean, env?: Partial<AnalyticsEnvironment> } = {}) {
  let now = 0
  let timers: { at: number, callback: () => void, id: number }[] = []
  let nextId = 1
  const sent: { url: string, body: Record<string, unknown> }[] = []
  const listeners: Record<string, (() => void)[]> = {}
  const document = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (name: string, callback: () => void) => { (listeners[name] ??= []).push(callback) },
    removeEventListener: (name: string, callback: () => void) => { listeners[name] = (listeners[name] ?? []).filter(item => item !== callback) },
  }
  const observers: FakeObserver[] = []
  class FakeObserver {
    observed = new Set<Element>()
    constructor(readonly callback: (entries: { target: Element, isIntersecting: boolean, intersectionRatio: number }[]) => void, readonly init: { threshold: number }) {
      observers.push(this)
    }

    observe(element: Element) { this.observed.add(element) }
    unobserve(element: Element) { this.observed.delete(element) }
    disconnect() { this.observed.clear() }
  }
  const env: AnalyticsEnvironment = {
    now: () => now,
    random: () => 0.5,
    setTimeout: (callback, ms) => {
      const id = nextId++
      timers.push({ at: now + ms, callback, id })
      return id
    },
    clearTimeout: (id) => { timers = timers.filter(timer => timer.id !== id) },
    sendBeacon: (url, body) => {
      sent.push({ url, body: JSON.parse(body) })
      return true
    },
    IntersectionObserver: FakeObserver as unknown as typeof IntersectionObserver,
    document: document as unknown as AnalyticsEnvironment['document'],
    window: document as unknown as AnalyticsEnvironment['window'],
    ...overrides.env,
  }
  const projectValue = overrides.project instanceof Error ? overrides.project : { ...project, ...overrides.project }
  const readProject = vi.fn(async () => {
    if (projectValue instanceof Error) throw projectValue
    return projectValue as Project
  })
  const analytics = createSurgeAnalytics({
    apiBaseUrl: 'https://media.example.com/api/v1',
    projectId: 'cmproject01',
    credential: overrides.credential ?? publishableCredential('sm_pk_test'),
    project: readProject,
    options: overrides.options ?? true,
  }, env)

  async function advance(ms: number) {
    // Les promesses en cours (projet, identifiant) se règlent avant que le temps passe, comme dans un navigateur.
    await flushPromises()
    now += ms
    for (;;) {
      const due = timers.filter(timer => timer.at <= now).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      timers = timers.filter(timer => timer !== due)
      due.callback()
      await flushPromises()
    }
    await flushPromises()
  }
  const emit = (name: string) => listeners[name]?.forEach(callback => callback())
  return { analytics, env, sent, document, observers, advance, emit, readProject }
}

async function flushPromises() {
  for (let index = 0; index < 5; index++) await Promise.resolve()
}

const element = (name = 'img') => ({ name }) as unknown as Element

/** `<video>` simulé : écouteurs, durée, position, plages lues. */
function fakeMedia(duration = 100) {
  const handlers: Record<string, ((event: Event) => void)[]> = {}
  const ranges: [number, number][] = []
  const media = {
    duration,
    currentTime: 0,
    played: { get length() { return ranges.length }, start: (index: number) => ranges[index]![0], end: (index: number) => ranges[index]![1] },
    addEventListener: (name: string, callback: (event: Event) => void) => { (handlers[name] ??= []).push(callback) },
    removeEventListener: (name: string, callback: (event: Event) => void) => { handlers[name] = (handlers[name] ?? []).filter(item => item !== callback) },
  }
  const fire = (name: string, target: unknown = media) => handlers[name]?.forEach(callback => callback({ target } as unknown as Event))
  const playTo = (time: number) => {
    const start = ranges.length ? ranges.at(-1)![1] : 0
    ranges.splice(0, ranges.length, [0, Math.max(start, time)])
    media.currentTime = time
    fire('timeupdate')
  }
  return { media: media as unknown as HTMLMediaElement, fire, playTo, handlers }
}

describe('options', () => {
  it('désactivé par défaut, hors navigateur, sans identifiant, avec GPC, hors échantillon', () => {
    expect(resolveAnalyticsOptions(undefined)).toBeNull()
    expect(resolveAnalyticsOptions(false)).toBeNull()
    expect(resolveAnalyticsOptions({ views: false, playback: false })).toBeNull()
    expect(resolveAnalyticsOptions(true)).toEqual({ sampleRate: 1, views: true, playback: true, respectPrivacySignals: true })
    expect(resolveAnalyticsOptions({ sampleRate: 5 })!.sampleRate).toBe(1)
    expect(resolveAnalyticsOptions({ sampleRate: 0 })!.sampleRate).toBe(0.01)
    const config = { apiBaseUrl: 'https://x/api/v1', projectId: 'p', credential: publishableCredential('sm_pk_x'), project: async () => project, options: true }
    expect(createSurgeAnalytics(config, null)).toBe(DISABLED_ANALYTICS)
    expect(createSurgeAnalytics({ ...config, credential: NO_CREDENTIAL }, setup().env)).toBe(DISABLED_ANALYTICS)
    expect(setup({ env: { globalPrivacyControl: true } }).analytics.enabled).toBe(false)
    expect(setup({ env: { globalPrivacyControl: true }, options: { respectPrivacySignals: false } }).analytics.enabled).toBe(true)
    expect(setup({ options: { sampleRate: 0.4 } }).analytics.enabled).toBe(false)
    expect(setup({ options: { sampleRate: 0.6 } }).analytics.enabled).toBe(true)
  })

  it('client : inactif sans l\'option, ou hors navigateur', () => {
    expect(createSurgeClient({ baseUrl: 'https://media.example.com', projectId: 'p', publishableKey: 'sm_pk_x' }).analytics.enabled).toBe(false)
    expect(createSurgeClient({ baseUrl: 'https://media.example.com', projectId: 'p', publishableKey: 'sm_pk_x', analytics: true }).analytics.enabled).toBe(false)
  })

  it('plages lues additionnées', () => {
    expect(playedSeconds({ length: 2, start: i => [0, 30][i]!, end: i => [12.5, 40][i]! })).toBe(22.5)
  })
})

describe('file et envois', () => {
  it('toutes les 10 s, par sendBeacon, clé dans le corps, échantillonnage annoncé', async () => {
    const { analytics, sent, advance } = setup({ options: { sampleRate: 0.6 } })
    analytics.record({ type: 'view', mediaId: 'm1' })
    analytics.record({ type: 'view', mediaId: 'm2' })
    await advance(ANALYTICS_FLUSH_MS - 1)
    expect(sent).toEqual([])
    await advance(1)
    expect(sent).toEqual([{
      url: 'https://media.example.com/api/v1/projects/cmproject01/events',
      body: { key: 'sm_pk_test', sampleRate: 0.6, events: [{ type: 'view', mediaId: 'm1' }, { type: 'view', mediaId: 'm2' }] },
    }])
  })

  it('par lots de 100 ; page cachée : envoi immédiat', async () => {
    const { analytics, sent, document, emit, advance } = setup()
    analytics.record({ type: 'view', mediaId: 'm0' })
    await flushPromises()
    for (let index = 1; index < 150; index++) analytics.record({ type: 'view', mediaId: `m${index}` })
    document.visibilityState = 'hidden'
    emit('visibilitychange')
    expect(sent.map(batch => (batch.body.events as unknown[]).length)).toEqual([100, 50])
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent).toHaveLength(2)
  })

  it('jeton délégué : champ `token` ; repli fetch keepalive si sendBeacon refuse', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    const credential: Credential = { ...publishableCredential('sm_pk_unused'), kind: 'delegated', authorization: async () => 'Bearer sm_dt_abc' }
    const { analytics, emit } = setup({ credential, env: { sendBeacon: () => false, fetch } })
    analytics.record({ type: 'play', mediaId: 'v1' })
    await flushPromises()
    emit('pagehide')
    expect(fetch).toHaveBeenCalledWith('https://media.example.com/api/v1/projects/cmproject01/events', expect.objectContaining({ method: 'POST', keepalive: true, credentials: 'omit' }))
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ token: 'sm_dt_abc', events: [{ type: 'play', mediaId: 'v1' }] })
  })

  it('projet qui refuse le signal (ou serveur antérieur à 0.4.0) : tout s\'arrête', async () => {
    for (const refused of [{ componentSignal: false }, { componentSignal: undefined }]) {
      const { analytics, sent, advance } = setup({ project: refused as Partial<Project> })
      analytics.record({ type: 'view', mediaId: 'm1' })
      await advance(ANALYTICS_FLUSH_MS)
      expect(sent).toEqual([])
      expect(analytics.enabled).toBe(false)
      expect(analytics.observeView(element(), 'm1')).toBeTypeOf('function')
    }
  })

  it('projet illisible : le serveur décide', async () => {
    const { analytics, sent, advance } = setup({ project: new Error('réseau') })
    analytics.record({ type: 'view', mediaId: 'm1' })
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent).toHaveLength(1)
  })
})

describe('vues', () => {
  it('visible à 50 % pendant 1 s, une fois par élément et par média', async () => {
    const { analytics, observers, sent, advance } = setup()
    const img = element()
    analytics.observeView(img, 'm1')
    const [observer] = observers
    expect(observer!.init.threshold).toBe(0.5)
    observer!.callback([{ target: img, isIntersecting: true, intersectionRatio: 0.6 }])
    await advance(500)
    observer!.callback([{ target: img, isIntersecting: true, intersectionRatio: 0.3 }])
    await advance(1000)
    observer!.callback([{ target: img, isIntersecting: true, intersectionRatio: 0.9 }])
    await advance(1000)
    expect(observer!.observed.has(img)).toBe(false)
    analytics.observeView(img, 'm1')
    expect(observer!.observed.has(img)).toBe(false)
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent[0]!.body.events).toEqual([{ type: 'view', mediaId: 'm1' }])
  })

  it('page cachée : la minuterie s\'arrête et repart au retour', async () => {
    const { analytics, observers, document, emit, advance, sent } = setup()
    const img = element()
    analytics.observeView(img, 'm1')
    observers[0]!.callback([{ target: img, isIntersecting: true, intersectionRatio: 1 }])
    document.visibilityState = 'hidden'
    await advance(1500)
    expect(observers[0]!.observed.has(img)).toBe(true)
    document.visibilityState = 'visible'
    emit('visibilitychange')
    await advance(1000)
    expect(observers[0]!.observed.has(img)).toBe(false)
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent[0]!.body.events).toEqual([{ type: 'view', mediaId: 'm1' }])
  })

  it('arrêt avant la seconde : aucune vue', async () => {
    const { analytics, observers, advance, sent } = setup()
    const img = element()
    const stop = analytics.observeView(img, 'm1')
    observers[0]!.callback([{ target: img, isIntersecting: true, intersectionRatio: 1 }])
    stop()
    await advance(ANALYTICS_FLUSH_MS + 1000)
    expect(sent).toEqual([])
  })
})

describe('lectures', () => {
  it('première lecture, quartiles, fin à 98 %, temps lu à la pause', async () => {
    const { analytics, sent, advance } = setup()
    const { media, fire, playTo } = fakeMedia(100)
    analytics.trackPlayback(media, 'v1')
    playTo(10)
    fire('playing')
    fire('playing')
    playTo(30)
    playTo(55)
    fire('pause')
    playTo(98.5)
    fire('ended')
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent[0]!.body.events).toEqual([
      { type: 'play', mediaId: 'v1' },
      { type: 'q25', mediaId: 'v1' },
      { type: 'q50', mediaId: 'v1' },
      { type: 'watch', mediaId: 'v1', seconds: 55 },
      { type: 'q75', mediaId: 'v1' },
      { type: 'complete', mediaId: 'v1' },
      { type: 'watch', mediaId: 'v1', seconds: 43 },
    ])
  })

  it('temps lu versé en quittant la page ; erreur de l\'élément ou de sa dernière source, une fois', async () => {
    const { analytics, sent, emit } = setup()
    const { media, fire, playTo } = fakeMedia(Number.POSITIVE_INFINITY)
    analytics.trackPlayback(media, 'live')
    fire('playing')
    playTo(12.7)
    const first = { matches: () => true, nextElementSibling: {} }
    const last = { matches: () => true, nextElementSibling: null }
    fire('error', first)
    fire('error', last)
    fire('error')
    await flushPromises()
    emit('pagehide')
    expect(sent[0]!.body.events).toEqual([
      { type: 'play', mediaId: 'live' },
      { type: 'error', mediaId: 'live' },
      { type: 'watch', mediaId: 'live', seconds: 12 },
    ])
  })

  it('arrêt : écouteurs retirés, temps en attente envoyé', async () => {
    const { analytics, sent, advance } = setup()
    const { media, fire, playTo, handlers } = fakeMedia(60)
    const stop = analytics.trackPlayback(media, 'v1')
    fire('playing')
    playTo(5)
    stop()
    expect(Object.values(handlers).every(list => list.length === 0)).toBe(true)
    await advance(ANALYTICS_FLUSH_MS)
    expect(sent[0]!.body.events).toContainEqual({ type: 'watch', mediaId: 'v1', seconds: 5 })
  })

  it('lectures désactivées : rien n\'est suivi', () => {
    const { analytics } = setup({ options: { playback: false } })
    const { media, handlers } = fakeMedia()
    analytics.trackPlayback(media, 'v1')
    expect(Object.keys(handlers)).toEqual([])
  })
})
