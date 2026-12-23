import { readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeError, errorText, jsonLogLine, logLocale, prismaErrorMessage, withoutStack } from '#shared/log'
import { redactText } from '#shared/redact'
import deliveryErrorHandler, { loggedPath } from '../server/lib/http/error-handler'
import { toProblem } from '../server/lib/api/problem'
import { configureLog, log, logMessage, resolveLogSettings } from '../server/lib/log'
import { captureConsole, markReported } from '../server/lib/log/capture'
import { en } from '../server/lib/log/messages/en'
import { fr } from '../server/lib/log/messages/fr'

const EMAIL = ['jane.doe', 'example.com'].join('@')
const DEFAULTS = { format: 'text', level: 'info', requests: 'off', locale: 'fr' } as const

/** Lignes JSON écrites sur les deux sorties pendant un test. */
function captureStreams() {
  const lines: { stream: 'stdout' | 'stderr', line: Record<string, unknown> & { error?: { message: string }, bytes?: number } }[] = []
  for (const stream of ['stdout', 'stderr'] as const) {
    vi.spyOn(process[stream], 'write').mockImplementation((chunk) => {
      const text = String(chunk)
      expect(text.endsWith('\n')).toBe(true)
      expect(text.trimEnd()).not.toContain('\n')
      lines.push({ stream, line: JSON.parse(text) })
      return true
    })
  }
  return lines
}

afterEach(() => {
  configureLog(DEFAULTS)
  vi.restoreAllMocks()
})

describe('catalogue des messages', () => {
  const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()

  it('mêmes codes et mêmes champs en français et en anglais, une phrase chacun', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort())
    for (const [event, text] of Object.entries(fr)) {
      const translated = en[event as keyof typeof fr]
      expect(params(translated), event).toEqual(params(text))
      expect(text, event).toMatch(/\.$/)
      expect(translated, event).toMatch(/\.$/)
      // Reste de français dans un message anglais : espace avant « : », guillemets.
      expect(translated, event).not.toMatch(/ [:;]|[«»]/)
      expect(event).toMatch(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)
    }
  })

  it('aucun champ réservé ni sensible, chaque code est utilisé', () => {
    const reserved = ['time', 'level', 'event', 'msg', 'service', 'version', 'role', 'instance', 'error', 'email']
    for (const text of Object.values(fr)) expect(params(text).filter(name => reserved.includes(name!))).toEqual([])
    const root = join(import.meta.dirname, '../server')
    const sources = (readdirSync(root, { recursive: true }) as string[])
      .filter(file => file.endsWith('.ts') && !/generated|messages/.test(file))
      .map(file => readFileSync(join(root, file), 'utf8')).join('\n')
    // `demo.accounts.<problème>` : code composé (server/utils/demo.ts).
    const unused = Object.keys(fr).filter(event => !event.startsWith('demo.accounts.') && !sources.includes(`'${event}'`))
    expect(unused).toEqual([])
  })
})

describe('format texte', () => {
  it('préfixe, message, puis l\'erreur ; langue de SURGE_MEDIA_LANG', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    log.warn('media.cover.failed', { mediaId: 'm1' })
    expect(warn).toHaveBeenLastCalledWith('[surge-media] Pochette du son m1 non reprise comme affiche.')
    log.warn('media.cover.failed', { mediaId: 'm1' }, withoutStack(new Error('illisible')))
    expect(warn).toHaveBeenLastCalledWith('[surge-media] Pochette du son m1 non reprise comme affiche :', 'Error: illisible')
    configureLog({ locale: logLocale('en_US.UTF-8') })
    log.warn('media.cover.failed', { mediaId: 'm1' }, withoutStack(new Error('unreadable')))
    expect(warn).toHaveBeenLastCalledWith('[surge-media] Cover art of audio file m1 not used as its poster:', 'Error: unreadable')
    expect([logLocale(undefined), logLocale('fr'), logLocale('de'), logLocale('EN')]).toEqual(['fr', 'fr', 'fr', 'en'])
  })

  it('niveau minimal ; champ absent laissé visible ; point jamais doublé', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    configureLog({ level: 'warn' })
    log.info('demo.reset.started')
    expect(info).not.toHaveBeenCalled()
    expect(logMessage('media.cover.failed', {})).toContain('{mediaId}')
    expect(logMessage('video.stream.failed', { mediaId: 'm1', code: 'X', detail: 'Erreur interne.' })).toBe('Streaming du média m1 non produit : X — Erreur interne.')
  })
})

describe('format JSON', () => {
  it('une ligne par événement : code, message, processus, champs, erreur ; sortie selon le niveau', () => {
    const lines = captureStreams()
    configureLog({ format: 'json', locale: 'en' }, { version: '0.5.0', role: 'worker', instance: 'web-1' })
    log.warn('video.job.failed', { jobId: 'j1', mediaId: 'm1', code: 'TOO_LONG', detail: 'x', attempt: undefined })
    log.info('search.index.done', { count: 3 })
    log.error('cache.revision.failed', { scope: 'project:p1' }, new Error('first\nsecond'))
    expect(lines.map(({ stream }) => stream)).toEqual(['stderr', 'stdout', 'stderr'])
    expect(lines[0]!.line).toEqual({
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
      level: 'warn',
      event: 'video.job.failed',
      msg: 'Processing job j1 (media m1): TOO_LONG — x (final failure).',
      service: 'surge-media',
      version: '0.5.0',
      role: 'worker',
      instance: 'web-1',
      jobId: 'j1',
      mediaId: 'm1',
      code: 'TOO_LONG',
      detail: 'x',
    })
    expect(lines[2]!.line.error).toMatchObject({ name: 'Error', message: 'first\nsecond', stack: expect.stringContaining('log.test.ts') })
  })

  it('erreur 500 de l\'API v1 : même identifiant que dans la réponse', () => {
    const lines = captureStreams()
    configureLog({ format: 'json' })
    expect(toProblem(new Error('boom'), 'r-42').code).toBe('INTERNAL_ERROR')
    expect(lines[0]!.line).toMatchObject({ event: 'api.request.failed', requestId: 'r-42', error: { message: 'boom' } })
  })

  it('champ sensible masqué, champ réservé ignoré, texte borné', () => {
    const line = JSON.parse(jsonLogLine({ level: 'info', event: 'x.y', msg: 'm', fields: { email: EMAIL, apiToken: 't', password: 'p', signature: 's', ip: '203.0.113.9', level: 'faux', storageKey: 'originals/a.png', long: 'a'.repeat(5000) } }, { service: 'surge-media' }))
    expect(line).toMatchObject({ level: 'info', email: '****', apiToken: '****', password: '****', signature: '****', ip: '****', storageKey: 'originals/a.png' })
    expect(line.long.length).toBeLessThan(4200)
  })
})

describe('réglages', () => {
  it('valeurs connues, défauts, valeur inconnue signalée', () => {
    const problems: string[] = []
    expect(resolveLogSettings(undefined)).toEqual({ format: 'text', level: 'info', requests: 'off' })
    expect(resolveLogSettings({ format: ' JSON ', level: 'Debug', requests: 'all' })).toEqual({ format: 'json', level: 'debug', requests: 'all' })
    // destr rend un booléen pour « false ».
    expect(resolveLogSettings({ requests: false })).toMatchObject({ requests: 'off' })
    expect(resolveLogSettings({ format: 'xml', level: 'trace', requests: 'on' }, problem => problems.push(problem.name))).toEqual({ format: 'text', level: 'info', requests: 'off' })
    expect(problems).toEqual(['NUXT_LOG_FORMAT', 'NUXT_LOG_LEVEL', 'NUXT_LOG_REQUESTS'])
  })
})

describe('erreurs nettoyées', () => {
  it('texte libre : secrets, jetons et adresses e-mail retirés, adresse IP gardée', () => {
    const text = redactText(`550 <${EMAIL}> refused ; GET /m/a/v1/x.png?exp=1793041280&sig=deadbeef ; https://x.example/password/abcdefghijklmnop0123 ; postgres://u:pw@10.0.0.5:5432`)
    for (const leaked of [EMAIL, 'deadbeef', 'abcdefghijklmnop0123', 'u:pw']) expect(text).not.toContain(leaked)
    expect(text).toContain('10.0.0.5:5432')
  })

  it('Prisma : opération et raison, sans les valeurs ni le code source', () => {
    const validation = `\nInvalid \`prisma.setting.create()\` invocation:\n\n{\n  data: {\n    key: "${EMAIL}",\n    unknown: "valeur privée",\n    ~~~~~~~\n  }\n}\n\nUnknown argument \`unknown\`. Available options are marked with ?.`
    expect(prismaErrorMessage(validation)).toBe('prisma.setting.create(): Unknown argument `unknown`. Available options are marked with ?.')
    const pretty = '\nInvalid `prisma.user.count()` invocation in\nC:\\app\\server\\auth.ts:12:3\n\n  11 const secret = "valeur privée"\n→ 12 prisma.user.count(\nCan\'t reach database server at `localhost:5432`'
    expect(prismaErrorMessage(pretty)).not.toContain('C:\\app')
    expect(prismaErrorMessage('\nInvalid `prisma.setting.create()` invocation:\n\n\nUnique constraint failed on the fields: (`key`)')).toBe('prisma.setting.create(): Unique constraint failed on the fields: (`key`)')
    expect(prismaErrorMessage('Can\'t reach database server')).toBe('Can\'t reach database server')
    const error = Object.assign(new Error(validation), { name: 'PrismaClientValidationError', clientVersion: '7' })
    const text = `${JSON.stringify(describeError(error))}${errorText(describeError(error))}`
    expect(text).not.toContain('valeur privée')
    expect(text).not.toContain(EMAIL)
  })

  it('code, cause, erreurs groupées, valeur quelconque', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })
    const grouped = Object.assign(new AggregateError([refused], ''), { code: 'ECONNREFUSED' })
    expect(describeError(grouped)).toMatchObject({ name: 'AggregateError', code: 'ECONNREFUSED', message: refused.message })
    expect(errorText(describeError(new Error('échec', { cause: refused })))).toContain('[cause] Error: connect ECONNREFUSED')
    expect(describeError(Object.assign(new Error('x'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } }))).toMatchObject({ name: 'NoSuchKey', statusCode: 404 })
    expect(describeError('texte')).toEqual({ name: 'Error', message: 'texte' })
    expect(describeError(null).message).toBe('null')
    const loop = new Error('boucle')
    loop.cause = loop
    expect(describeError(loop).cause).toBeUndefined()
  })
})

describe('lignes de Nitro et des bibliothèques', () => {
  const fake = () => ({ error: vi.fn(), warn: vi.fn(), log: vi.fn(), info: vi.fn(), debug: vi.fn(), trace: vi.fn() })

  it('texte : inchangé, sauf une erreur déjà écrite, un niveau coupé ou les valeurs de Prisma', () => {
    const target = fake()
    const { error, log: write, debug } = target
    captureConsole(target as unknown as Console)
    const known = new Error('déjà écrite')
    markReported(known)
    target.error('[request error] [unhandled] [GET] http://x/m/a?sig=secret\n', known)
    expect(error).not.toHaveBeenCalled()
    const other = new Error('autre')
    target.error('[unhandledRejection]', other)
    expect(error).toHaveBeenCalledWith('[unhandledRejection]', other)
    target.error(Object.assign(new Error('\nInvalid `prisma.a.b()` invocation:\n\n{ v: "privé" }\n\nRaison'), { name: 'PrismaClientValidationError' }))
    expect(String(error.mock.lastCall![0])).toMatch(/^PrismaClientValidationError: prisma\.a\.b\(\): Raison/)
    target.log('Listening on http://[::]:3000')
    expect(write).toHaveBeenCalledWith('Listening on http://[::]:3000')
    target.debug('détail')
    expect(debug).not.toHaveBeenCalled()
  })

  it('JSON : une ligne `console`, arguments mis en forme et nettoyés ; restauration', () => {
    const target = fake()
    const original = target.warn
    const restore = captureConsole(target as unknown as Console)
    const lines = captureStreams()
    configureLog({ format: 'json' })
    target.log('Listening on %s', 'http://[::]:3000')
    target.warn('[unhandledRejection]', new Error('boom'), { url: '/m/a?exp=1&sig=deadbeef' })
    expect(lines[0]).toMatchObject({ stream: 'stdout', line: { level: 'info', event: 'console', msg: 'Listening on http://[::]:3000' } })
    expect(lines[1]).toMatchObject({ stream: 'stderr', line: { level: 'warn', event: 'console', error: { message: 'boom' } } })
    expect(JSON.stringify(lines)).not.toContain('deadbeef')
    restore()
    expect(target.warn).toBe(original)
  })
})

describe('erreur inattendue et journal des requêtes', () => {
  let server: Server
  let base: string
  const repeated = vi.fn()

  beforeAll(async () => {
    // h3 : celui de Nuxt, comme dans error-handler.test.ts.
    const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3') as typeof import('h3')
    for (const [name, value] of Object.entries(h3)) if (typeof value === 'function') vi.stubGlobal(name, value)
    const { default: requestLog } = await import('../server/middleware/0.request-log')
    const app = h3.createApp({
      onError: async (error, event) => {
        await deliveryErrorHandler(error, event, { defaultHandler: ({ statusCode }) => ({ status: statusCode, statusText: '', headers: {}, body: '{}' }) })
        // Ligne de Nitro : adresse complète de la requête.
        console.error(`[request error] [unhandled] [${event.method}] ${h3.getRequestURL(event)}\n`, error)
        repeated()
        if (!event.handled) await h3.send(event, 'erreur')
      },
    })
    const router = h3.createRouter()
    router.get('/api/v1/projects/:projectId/media', h3.defineEventHandler((event) => {
      event.context.requestId = 'r1'
      return { ok: true }
    }))
    router.get('/api/health', h3.defineEventHandler(() => 'ok'))
    router.get('/m/**', h3.defineEventHandler(() => {
      throw new TypeError(`panne pour ${EMAIL}`)
    }))
    app.use(requestLog)
    app.use(router)
    server = createServer(h3.toNodeListener(app))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise(resolve => server.close(resolve))
    vi.unstubAllGlobals()
  })
  let restore: () => void
  beforeEach(() => {
    restore = captureConsole()
  })
  afterEach(() => restore())

  it('erreur 500 : écrite une fois, vrai nom, sans adresse complète, signature ni nom de fichier', async () => {
    const lines = captureStreams()
    configureLog({ format: 'json' })
    await fetch(`${base}/m/cmabc123def/v1/photo-de-jane.png?exp=1793041280&kid=k&sig=deadbeef`)
    expect(repeated).toHaveBeenCalledOnce()
    expect(lines).toHaveLength(1)
    expect(lines[0]!.line).toMatchObject({ level: 'error', event: 'http.unhandled', method: 'GET', path: '/m/cmabc123def/…', route: '/m/**', area: 'delivery', status: 500, error: { name: 'TypeError', message: 'panne pour [e-mail]' } })
    expect(JSON.stringify(lines)).not.toMatch(/deadbeef|photo-de-jane|jane\.doe/)
  })

  it('requêtes : route et non adresse, ni IP ni navigateur ; sondes ignorées ; `errors` : 5xx seulement', async () => {
    const lines = captureStreams()
    const requests = () => lines.filter(({ line }) => line.event === 'http.request').map(({ line }) => line)
    const settled = async (count: number) => vi.waitFor(() => expect(requests()).toHaveLength(count))
    await (await fetch(`${base}/api/v1/projects/p-secret/media`)).text()
    configureLog({ format: 'json', requests: 'all' })
    await (await fetch(`${base}/api/health`)).text()
    await (await fetch(`${base}/api/v1/projects/p-secret/media?cursor=abc`, { headers: { 'user-agent': 'navigateur-de-jane' } })).text()
    await settled(1)
    expect(requests()[0]).toMatchObject({ level: 'info', method: 'GET', route: '/api/v1/projects/:projectId/media', area: 'api', status: 200, requestId: 'r1', durationMs: expect.any(Number) })
    expect(requests()[0]!.bytes).toBeGreaterThan(0)
    expect(JSON.stringify(lines)).not.toMatch(/p-secret|cursor|navigateur-de-jane|127\.0\.0\.1/)
    configureLog({ requests: 'errors' })
    await (await fetch(`${base}/api/v1/projects/p1/media`)).text()
    await (await fetch(`${base}/m/cmabc123def/v1/x.png`)).text()
    await settled(2)
    expect(requests()[1]).toMatchObject({ level: 'warn', status: 500, mediaId: 'cmabc123def' })
  })

  it('chemin écrit : sans requête, sans jeton', () => {
    expect(loggedPath('/password/abcdefghijklmnop0123?x=1')).toBe('/password/****')
    expect(loggedPath('/api/auth/password/abcdefghijklmnop0123')).toBe('/api/auth/password/****')
    expect(loggedPath('/admin/projects/p1')).toBe('/admin/projects/p1')
  })
})
