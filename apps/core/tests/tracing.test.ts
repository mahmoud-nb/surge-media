import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import deliveryErrorHandler from '../server/lib/http/error-handler'
import { configureLog, log, type LogEvent } from '../server/lib/log'
import { createSemaphore } from '../server/lib/media/processing'
import type { MediaStorage } from '../server/lib/storage'
import { tracedStorage } from '../server/lib/storage/traced'
import { BATCH_SIZE, createExporter, MAX_QUEUE } from '../server/lib/tracing/exporter'
import { traceRequests } from '../server/lib/tracing/http'
import { rejectedSpans, tracePayload, unixNano } from '../server/lib/tracing/otlp'
import { displayedUrl, parsePairs, resolveTracingSettings, tracesUrl } from '../server/lib/tracing/settings'
import { classifyError, contextSpan, currentSpan, detached, endTrace, installTracer, MAX_SPANS_PER_TRACE, parseTraceparent, runInSpan, type Span, startTrace, withSpan, withTrace } from '../server/lib/tracing/tracer'

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c'
const SPAN_ID = 'b7ad6b7169203331'
const IDENTITY = { version: '0.5.0', role: 'web', host: 'srv', instance: 'srv:1:ab' }

/** Traceur dont les opérations gardées arrivent dans une liste. */
function collect(): Span[] {
  const spans: Span[] = []
  installTracer(batch => spans.push(...batch))
  return spans
}

afterEach(() => {
  installTracer(null)
  vi.restoreAllMocks()
  configureLog({ format: 'text', level: 'info', requests: 'off', locale: 'fr' })
})

describe('traceur', () => {
  it('sans trace ouverte : la fonction est appelée telle quelle, rien n\'est gardé', async () => {
    expect(await withTrace('tâche', {}, async span => span)).toBeUndefined()
    const spans = collect()
    expect(await withSpan('étape', {}, async span => span)).toBeUndefined()
    expect(spans).toEqual([])
  })

  it('étapes imbriquées et simultanées : bon parent, une seule trace', async () => {
    const spans = collect()
    await withTrace('video.job', { id: 'j1' }, async () => {
      await Promise.all(['a', 'b'].map(name => withSpan(name, {}, async () => {
        await sleep(2)
        await withSpan(`${name}.sous-étape`, {}, async () => {})
      })))
    })
    const byName = new Map(spans.map(span => [span.name, span]))
    const root = byName.get('video.job')!
    expect(spans).toHaveLength(5)
    expect(new Set(spans.map(span => span.trace.traceId)).size).toBe(1)
    expect(root.parent?.spanId).toBeUndefined()
    for (const name of ['a', 'b']) {
      expect(byName.get(name)!.parent?.spanId).toBe(root.spanId)
      expect(byName.get(`${name}.sous-étape`)!.parent?.spanId).toBe(byName.get(name)!.spanId)
      expect(byName.get(name)!.end).toBeGreaterThan(byName.get(name)!.start)
    }
  })

  it('erreur : code seulement, jamais le message ; un refus attendu (4xx) n\'est pas un échec', async () => {
    const spans = collect()
    const secret = Object.assign(new Error('photo-de-jane.png refusée'), { code: 'EACCES' })
    const refusal = Object.assign(new Error('refus'), { statusCode: 415, data: { code: 'UNSUPPORTED_TYPE' } })
    await expect(withTrace('t', {}, () => withSpan('étape', {}, async () => {
      throw secret
    }))).rejects.toBe(secret)
    await expect(withTrace('u', {}, async () => {
      throw refusal
    })).rejects.toBe(refusal)
    expect(spans.map(({ name, failed, attributes }) => ({ name, failed, type: attributes['error.type'] }))).toEqual([
      { name: 'étape', failed: true, type: 'EACCES' },
      { name: 't', failed: true, type: 'EACCES' },
      { name: 'u', failed: false, type: 'UNSUPPORTED_TYPE' },
    ])
    expect(tracePayload(spans, {})).not.toContain('jane')
    expect(classifyError('texte')).toEqual({ type: 'Error', expected: false })
    expect(classifyError(new TypeError('x')).type).toBe('TypeError')
  })

  it('décision à la fin : tirage, erreur journalisée, sinon abandon', async () => {
    const spans = collect()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const open = (options = {}) => startTrace('GET', {}, options)
    endTrace(open())
    expect(spans).toHaveLength(0)
    endTrace(open({ drawn: true }))
    endTrace(open(), true)
    expect(spans).toHaveLength(2)
    const logged = open()
    runInSpan(logged, () => log.error('webhook.queue.failed'))
    endTrace(logged)
    expect(spans).toHaveLength(3)
  })

  it('après la réponse : aucune étape nouvelle, une étape déjà commencée est envoyée', async () => {
    const spans = collect()
    const root = startTrace('GET', {}, { drawn: true })
    let late: Promise<unknown> | undefined
    await runInSpan(root, async () => {
      late = withSpan('en cours', {}, async () => {
        await sleep(5)
        // Le contexte existe encore, mais n'accepte plus d'étape.
        expect(contextSpan()).toBeDefined()
        expect(currentSpan()).toBeUndefined()
        await withSpan('trop tard', {}, async () => {})
      })
    })
    endTrace(root)
    await late
    expect(spans.map(span => span.name)).toEqual(['GET', 'en cours'])
  })

  it('`detached` : travail de fond hors de la trace qui le réveille ; étapes d\'une trace bornées', async () => {
    const spans = collect()
    await withTrace('t', {}, async () => {
      await detached(() => withSpan('fond', {}, async () => {}))
      expect(currentSpan()).toBeDefined()
      for (let index = 0; index < MAX_SPANS_PER_TRACE + 5; index++) await withSpan('s', {}, async () => {})
    })
    expect(spans).toHaveLength(MAX_SPANS_PER_TRACE)
    expect(spans.some(span => span.name === 'fond')).toBe(false)
    expect(spans.at(-1)!.attributes['surgemedia.dropped_spans']).toBe(6)
  })

  it('traceparent : forme W3C, versions futures, identifiants nuls refusés', () => {
    expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01`)).toEqual({ traceId: TRACE_ID, spanId: SPAN_ID, sampled: true })
    expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-00`)?.sampled).toBe(false)
    expect(parseTraceparent(`cc-${TRACE_ID}-${SPAN_ID}-03-suite`)?.sampled).toBe(true)
    for (const header of [undefined, '', `ff-${TRACE_ID}-${SPAN_ID}-01`, `00-${TRACE_ID}-${SPAN_ID}-01-suite`, `00-${'0'.repeat(32)}-${SPAN_ID}-01`, `00-${TRACE_ID}-${'0'.repeat(16)}-01`, `00-${TRACE_ID.toUpperCase()}-${SPAN_ID}-01`]) {
      expect(parseTraceparent(header), header).toBeNull()
    }
  })

  it('file des traitements : la place cédée par une autre requête garde la bonne trace', async () => {
    const spans = collect()
    const semaphore = createSemaphore({ concurrency: 1, queue: 5 })
    await Promise.all(['r1', 'r2', 'r3'].map(name => withTrace(name, {}, () => semaphore.run(() => withSpan(`${name}.calcul`, {}, () => sleep(2))))))
    for (const name of ['r1', 'r2', 'r3']) {
      const root = spans.find(span => span.name === name)!
      expect(spans.find(span => span.name === `${name}.calcul`)).toMatchObject({ parent: { spanId: root.spanId }, trace: { traceId: root.trace.traceId } })
    }
  })

  it('stockage : opération, pilote et taille, jamais la clé', async () => {
    const raw = { driver: 's3', stat: async () => ({ size: 3 }), getStream: async () => null, put: async () => {}, localPath: () => 'x' } as unknown as MediaStorage
    expect(tracedStorage(raw)).toBe(raw)
    const spans = collect()
    const storage = tracedStorage(raw)
    expect(storage.localPath!('k')).toBe('x')
    await withTrace('t', {}, async () => {
      await storage.stat('originals/cle-secrete.png')
      await storage.getStream('originals/cle-secrete.png', { start: 0, end: 1 })
      await storage.put('originals/cle-secrete.png', null as never, { contentType: 'image/png', size: 42 })
    })
    expect(spans.map(span => span.name)).toEqual(['storage.stat', 'storage.get', 'storage.put', 't'])
    expect(spans[2]).toMatchObject({ kind: 3, attributes: { 'surgemedia.storage.driver': 's3', 'surgemedia.file.size': 42 } })
    expect(tracePayload(spans, {})).not.toContain('cle-secrete')
  })
})

describe('format OTLP/JSON', () => {
  it('nanosecondes exactes, identifiants en hexadécimal, entiers en texte', () => {
    expect(unixNano(1_793_000_000_123.456)).toMatch(/^17930000001234\d{5}$/)
    expect(unixNano(1_793_000_000_123)).toBe('1793000000123000000')
    const span = startTrace('GET /x', { texte: 'é', entier: 200, décimal: 0.5, vrai: true, absent: undefined, nan: Number.NaN, long: 'a'.repeat(5000) }, { kind: 2, parent: { traceId: TRACE_ID, spanId: SPAN_ID } })
    span.end = span.start + 1
    span.failed = true
    const { resourceSpans: [resource] } = JSON.parse(tracePayload([span], { 'service.name': 'surge-media' }, '0.5.0'))
    expect(resource.resource.attributes).toEqual([{ key: 'service.name', value: { stringValue: 'surge-media' } }])
    expect(resource.scopeSpans[0].scope).toEqual({ name: 'surge-media', version: '0.5.0' })
    const [sent] = resource.scopeSpans[0].spans
    expect(sent).toMatchObject({ traceId: TRACE_ID, parentSpanId: SPAN_ID, name: 'GET /x', kind: 2, status: { code: 2 } })
    expect(sent.spanId).toMatch(/^[0-9a-f]{16}$/)
    expect(Number(BigInt(sent.endTimeUnixNano) - BigInt(sent.startTimeUnixNano))).toBeCloseTo(1e6, -3)
    const values = Object.fromEntries(sent.attributes.map((item: { key: string, value: unknown }) => [item.key, item.value]))
    expect(values).toMatchObject({ texte: { stringValue: 'é' }, entier: { intValue: '200' }, décimal: { doubleValue: 0.5 }, vrai: { boolValue: true } })
    expect(Object.keys(values)).not.toContain('absent')
    expect(Object.keys(values)).not.toContain('nan')
    expect(values.long.stringValue).toHaveLength(2049)
  })

  it('refus partiel du collecteur', () => {
    expect(rejectedSpans('{"partialSuccess":{"rejectedSpans":"5","errorMessage":"x"}}')).toBe(5)
    for (const body of ['', '{}', '{"partialSuccess":{}}', 'null', '<html>']) expect(rejectedSpans(body)).toBe(0)
  })
})

describe('réglages', () => {
  const resolve = (config: Record<string, unknown>, env: Record<string, string>) => {
    const warnings: LogEvent[] = []
    const result = resolveTracingSettings(config, env, IDENTITY, event => warnings.push(event))
    return { ...result, warnings }
  }
  const ENDPOINT = { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }

  it('une variable OTEL_* seule n\'active rien ; activé sans adresse : coupé, avec un avertissement', () => {
    expect(resolve({}, ENDPOINT)).toMatchObject({ settings: null, disabledBy: 'setting', warnings: [] })
    expect(resolve({ enabled: 'on' }, {})).toMatchObject({ disabledBy: 'endpoint_missing', warnings: ['tracing.endpoint.missing'] })
    expect(resolve({ enabled: 'on' }, { OTEL_EXPORTER_OTLP_ENDPOINT: 'collector:4318' })).toMatchObject({ disabledBy: 'endpoint_invalid', warnings: ['tracing.endpoint.invalid'] })
    expect(resolve({ enabled: 'on' }, { ...ENDPOINT, OTEL_SDK_DISABLED: 'true' }).disabledBy).toBe('sdk_disabled')
  })

  it('défauts, puis variables normalisées', () => {
    expect(resolve({ enabled: 'on' }, ENDPOINT)).toMatchObject({
      warnings: [],
      settings: { url: 'http://collector:4318/v1/traces', headers: {}, ratio: 0.1, deliveryRatio: 0.01, slowMs: 1000, trustParent: false, gzip: true, timeoutMs: 10_000, resource: { 'service.name': 'surge-media', 'surgemedia.role': 'web' } },
    })
    const { settings, warnings } = resolve({ enabled: true, deliveryRatio: 0, slowMs: '250', trustParent: 'on' }, {
      ...ENDPOINT,
      OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Bearer%20abc,x-team = media',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc',
      OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
      OTEL_TRACES_SAMPLER_ARG: '2',
      OTEL_SERVICE_NAME: 'medias',
      OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=production,service.name=ignoré',
    })
    expect(settings).toMatchObject({ headers: { 'authorization': 'Bearer abc', 'x-team': 'media' }, gzip: false, ratio: 0.1, deliveryRatio: 0, slowMs: 250, trustParent: true })
    expect(settings!.resource).toMatchObject({ 'service.name': 'medias', 'deployment.environment.name': 'production' })
    expect(warnings).toEqual(['tracing.protocol.unsupported', 'config.number.invalid'])
    expect(resolve({ enabled: 'on' }, { ...ENDPOINT, OTEL_TRACES_SAMPLER: 'parentbased_always_on' }).settings!.ratio).toBe(1)
  })

  it('adresse : celle des traces telle quelle ; identifiants déplacés dans l\'en-tête et jamais affichés', () => {
    expect(String(tracesUrl({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com/base/' }))).toBe('https://otlp.example.com/base/v1/traces')
    expect(String(tracesUrl({ ...ENDPOINT, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://t.example.com/ingest' }))).toBe('https://t.example.com/ingest')
    const { settings } = resolve({ enabled: 'on' }, { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://user:p%40ss@otlp.example.com' })
    expect(settings!.url).toBe('https://otlp.example.com/v1/traces')
    expect(Buffer.from(settings!.headers.authorization!.slice(6), 'base64').toString()).toBe('user:p@ss')
    expect(displayedUrl('https://u:p@h.example.com/v1/traces?api_key=secret')).toBe('https://h.example.com/v1/traces')
    expect(parsePairs(' a=1 ,, b=x%2Cy,c=%zz,=vide')).toEqual({ a: '1', b: 'x,y', c: '%zz' })
  })
})

/** Collecteur d'essai : réponses programmées, corps reçus. */
async function collector() {
  const received: { headers: IncomingHttpHeaders, names: string[] }[] = []
  const answers: { status: number, headers?: Record<string, string>, body?: string, delayMs?: number }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const payload = JSON.parse((req.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString())
    received.push({ headers: req.headers, names: payload.resourceSpans[0].scopeSpans[0].spans.map((span: { name: string }) => span.name) })
    const answer = answers.shift() ?? { status: 200, body: '{}' }
    if (answer.delayMs) await sleep(answer.delayMs)
    res.writeHead(answer.status, answer.headers).end(answer.body)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/traces`
  return { received, answers, url, close: () => new Promise(resolve => (server.closeAllConnections(), server.close(resolve))) }
}

const batchOf = (count: number, name = 's') => Array.from({ length: count }, () => {
  const span = startTrace(name, {})
  span.end = span.start
  return span
})

describe('envoi', () => {
  const warnings: { event: string, fields: unknown }[] = []
  const make = (url: string, options = {}) => createExporter({ url, headers: { authorization: 'Bearer jeton' }, resource: {}, timeoutMs: 2000, gzip: true, warn: (event, ...[fields]) => warnings.push({ event, fields }), ...options })
  afterEach(() => {
    warnings.length = 0
    vi.useRealTimers()
  })

  it('un lot plein part aussitôt, le reste à l\'arrêt ; en-têtes et compression', async () => {
    const target = await collector()
    const exporter = make(target.url)
    exporter.enqueue(batchOf(BATCH_SIZE + 3))
    await vi.waitFor(() => expect(exporter.status().sent).toBe(BATCH_SIZE))
    expect(exporter.status().queued).toBe(3)
    await exporter.stop(2000)
    expect(target.received.map(item => item.names.length)).toEqual([BATCH_SIZE, 3])
    expect(target.received[0]!.headers).toMatchObject({ 'authorization': 'Bearer jeton', 'content-type': 'application/json', 'content-encoding': 'gzip' })
    expect(exporter.status()).toMatchObject({ sent: BATCH_SIZE + 3, dropped: 0, queued: 0, lastError: null })
    exporter.enqueue(batchOf(1))
    expect(exporter.status().queued).toBe(0)
    await target.close()
  })

  it('erreur passagère : même lot renvoyé après Retry-After ; refus définitif : lot abandonné, un seul avertissement', async () => {
    const target = await collector()
    const exporter = make(target.url)
    target.answers.push({ status: 503, headers: { 'retry-after': '0' } }, { status: 200, body: '{"partialSuccess":{"rejectedSpans":"2"}}' }, { status: 400 }, { status: 302, headers: { location: 'http://127.0.0.1:1/' } })
    exporter.enqueue(batchOf(BATCH_SIZE, 'premier'))
    await vi.waitFor(() => expect(exporter.status().sent).toBe(BATCH_SIZE - 2))
    expect(target.received).toHaveLength(2)
    exporter.enqueue(batchOf(BATCH_SIZE))
    await vi.waitFor(() => expect(exporter.status().lastError?.reason).toBe('HTTP 400'))
    exporter.enqueue(batchOf(BATCH_SIZE))
    await vi.waitFor(() => expect(exporter.status().lastError?.reason).toBe('HTTP 302'))
    expect(exporter.status().dropped).toBe(2 + 2 * BATCH_SIZE)
    expect(warnings).toEqual([{ event: 'tracing.spans.dropped', fields: { count: 2, reason: 'rejected' } }])
    await exporter.stop(100)
    await target.close()
  })

  it('collecteur injoignable : file bornée, pertes comptées, l\'appel ne bloque jamais', async () => {
    const exporter = make('http://127.0.0.1:1/v1/traces')
    for (let index = 0; index < 12; index++) exporter.enqueue(batchOf(BATCH_SIZE))
    expect(exporter.status().queued).toBeLessThanOrEqual(MAX_QUEUE + BATCH_SIZE)
    expect(exporter.status().dropped).toBeGreaterThan(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.fields).toMatchObject({ reason: 'queue_full' })
    await exporter.stop(1000)
    expect(exporter.status()).toMatchObject({ sent: 0, dropped: 12 * BATCH_SIZE, queued: 0 })
    expect(exporter.status().lastError!.reason).toMatch(/^[A-Z]+$|^network$/)
  })

  it('collecteur muet : l\'arrêt respecte son délai', async () => {
    const target = await collector()
    target.answers.push({ status: 200, delayMs: 3000 })
    const exporter = make(target.url)
    exporter.enqueue(batchOf(4))
    const started = performance.now()
    await exporter.stop(150)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(exporter.status()).toMatchObject({ dropped: 4, lastError: { reason: 'stopped' } })
    await target.close()
  })
})

describe('requêtes HTTP', () => {
  let server: Server
  let base: string
  let h3: typeof import('h3')
  let options = { ratio: 1, deliveryRatio: 1, slowMs: 1000, trustParent: false }
  const jsonLines: Record<string, unknown>[] = []

  beforeAll(async () => {
    h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3')
    for (const [name, value] of Object.entries(h3)) if (typeof value === 'function') vi.stubGlobal(name, value)
    const { default: requestLog } = await import('../server/middleware/0.request-log')
    const app = h3.createApp({
      onError: async (error, event) => {
        await deliveryErrorHandler(error, event, { defaultHandler: ({ statusCode }) => ({ status: statusCode, statusText: '', headers: {}, body: '{}' }) })
        if (!event.handled) await h3.send(event, 'erreur')
      },
    })
    const router = h3.createRouter()
    router.get('/api/v1/projects/:projectId/media', h3.defineEventHandler(async (event) => {
      event.context.requestId = 'r1'
      event.context.apiProjectId = 'p1'
      return withSpan('étape', {}, async () => ({ ok: true }))
    }))
    router.get('/api/health', h3.defineEventHandler(() => 'ok'))
    router.get('/lent', h3.defineEventHandler(() => sleep(30).then(() => 'ok')))
    router.get('/m/**', h3.defineEventHandler((event) => {
      if (event.path.includes('panne')) throw new TypeError('panne')
      return 'fichier'
    }))
    app.use(requestLog)
    app.use(router)
    const original = app.handler
    app.handler = (event => traceRequests(original as never, options)(event)) as typeof app.handler
    server = createServer(h3.toNodeListener(app))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise(resolve => (server.closeAllConnections(), server.close(resolve)))
    vi.unstubAllGlobals()
  })

  async function call(path: string, next: Partial<typeof options> = {}, headers: Record<string, string> = {}): Promise<Span[]> {
    options = { ratio: 1, deliveryRatio: 1, slowMs: 1000, trustParent: false, ...next }
    const spans = collect()
    jsonLines.length = 0
    for (const stream of ['stdout', 'stderr'] as const) {
      vi.spyOn(process[stream], 'write').mockImplementation((chunk) => {
        jsonLines.push(JSON.parse(String(chunk)))
        return true
      })
    }
    configureLog({ format: 'json', requests: 'all' })
    await fetch(base + path, { headers }).then(response => response.text())
    await vi.waitFor(() => expect(jsonLines.length).toBeGreaterThan(0), { timeout: 200 }).catch(() => {})
    return spans
  }

  it('nom et attributs : route, statut, projet ; jamais l\'adresse ; journal relié à la trace', async () => {
    const [step, root] = await call('/api/v1/projects/p1/media?q=jane&cursor=abc')
    expect(step).toMatchObject({ name: 'étape', parent: { spanId: root!.spanId } })
    expect(root).toMatchObject({ name: 'GET /api/v1/projects/:projectId/media', kind: 2, failed: false })
    expect(root!.attributes).toMatchObject({ 'http.route': '/api/v1/projects/:projectId/media', 'http.response.status_code': 200, 'surgemedia.area': 'api', 'surgemedia.project.id': 'p1', 'surgemedia.request.id': 'r1' })
    expect(tracePayload([step!, root!], {})).not.toMatch(/jane|cursor|127\.0\.0\.1/)
    expect(jsonLines).toMatchObject([{ event: 'http.request', trace_id: root!.trace.traceId, span_id: root!.spanId }])
  })

  it('tirage : rien hors tirage, sauf une requête lente ou en erreur ; sondes et fichiers de l\'interface écartés', async () => {
    const never = { ratio: 0, deliveryRatio: 0 }
    expect(await call('/api/v1/projects/p1/media', never)).toEqual([])
    expect((await call('/lent', { ...never, slowMs: 10 })).map(span => span.name)).toEqual(['GET /lent'])
    expect(await call('/api/health')).toEqual([])
    expect(await call('/_nuxt/entry.js')).toEqual([])
    expect(await call('/m/cmabc123def/v1/photo.png', never)).toEqual([])
    expect((await call('/m/cmabc123def/v1/photo-de-jane.png'))[0]).toMatchObject({ name: 'GET /m/**', attributes: { 'surgemedia.media.id': 'cmabc123def' } })
  })

  it('erreur 500 de /m/ non tirée : trace ouverte après coup, reliée à la ligne du journal', async () => {
    const spans = await call('/m/cmabc123def/v1/panne-de-jane.png?sig=deadbeef', { ratio: 0, deliveryRatio: 0 })
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject({ name: 'GET /m/**', failed: true, attributes: { 'http.response.status_code': 500, 'error.type': '500' } })
    expect(spans[0]!.end - spans[0]!.start).toBeGreaterThan(0)
    const error = jsonLines.find(line => line.event === 'http.unhandled')
    expect(error).toMatchObject({ trace_id: spans[0]!.trace.traceId })
    expect(tracePayload(spans, {})).not.toMatch(/jane|deadbeef/)
  })

  it('traceparent : ignoré par défaut ; accepté, il fixe l\'identifiant et la décision', async () => {
    const headers = { traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` }
    expect((await call('/lent', {}, headers))[0]!.trace.traceId).not.toBe(TRACE_ID)
    expect((await call('/lent', { ratio: 0, trustParent: true }, headers))[0]).toMatchObject({ parent: { spanId: SPAN_ID }, trace: { traceId: TRACE_ID } })
    expect(await call('/lent', { ratio: 1, trustParent: true }, { traceparent: `00-${TRACE_ID}-${SPAN_ID}-00` })).toEqual([])
  })
})
