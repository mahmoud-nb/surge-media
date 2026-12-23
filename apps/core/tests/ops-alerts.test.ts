import { readdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DISK_LOW_BYTES,
  isDiskLow,
  judgeDisks,
  judgeHttpErrors,
  judgeProbe,
  judgeVideoFailures,
  judgeVideoQueue,
  judgeWebhookBacklog,
  OPS_ALERT_CODES,
  opsAlertKey,
  type OperationsAlertCode,
  type OpsVerdict,
  VIDEO_STUCK_MS,
  WEBHOOK_BACKLOG,
} from '#shared/utils/ops-alerts'
import en from '../i18n/locales/en.json'
import fr from '../i18n/locales/fr.json'
import { PrismaClient } from '../server/generated/prisma/sqlite/client'
import { type AlertSubscriber, readSubscribers, sendAlertTest, sendNotices } from '../server/lib/alerts/channels'
import { notifyExpiringCredentials } from '../server/lib/alerts/credentials'
import { createHttpErrorCounter } from '../server/lib/alerts/http'
import { type AlertMonitorDeps, createAlertMonitor } from '../server/lib/alerts/monitor'
import { type OpsVerdicts, readDisks } from '../server/lib/alerts/probes'
import { useOpsWebhook } from '../server/lib/alerts/settings'
import { type Notice, NOTICE_MAX_ATTEMPTS, purgeResolvedAlerts } from '../server/lib/alerts/store'
import { resolveOpsWebhook } from '../server/lib/alerts/webhook'
import { credentialExpiringMail } from '../server/lib/mail/credential-expiring'
import { type OpsAlertNotice, opsAlertMail, opsMessage } from '../server/lib/mail/ops-alert'
import { mailEnabled, sendMail } from '../server/lib/mail/transport'
import { probe, withDeadline } from '../server/lib/deadline'
import { webhookSignatureMatches } from '../server/lib/webhooks/signature'

vi.mock('../server/lib/mail/transport', () => ({ mailEnabled: vi.fn(() => true), sendMail: vi.fn(async () => {}) }))
vi.mock('../server/lib/alerts/settings', () => ({ useOpsWebhook: vi.fn(() => ({ target: null, origin: null, disabledBy: 'unset' })) }))

const GIB = 1024 ** 3
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const START = Date.UTC(2026, 11, 23, 8)
const SECRET = `whsec_${Buffer.alloc(32, 7).toString('base64')}`

// Base SQLite en mémoire avec toutes les migrations : unicité et écritures conditionnelles réelles.
let prisma: PrismaClient
beforeAll(async () => {
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: ':memory:' }), errorFormat: 'minimal' })
  const migrations = join(import.meta.dirname, '../prisma/migrations/sqlite')
  for (const name of readdirSync(migrations, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
    const sql = readFileSync(join(migrations, name, 'migration.sql'), 'utf8').replace(/^--.*$/gm, '')
    for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await prisma.$executeRawUnsafe(statement)
  }
})
afterAll(() => prisma.$disconnect())

beforeEach(() => {
  vi.stubGlobal('isUniqueViolation', (error: { code?: string }) => error?.code === 'P2002')
  vi.stubGlobal('useRuntimeConfig', () => ({ siteUrl: 'https://media.example.com/' }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(sendMail).mockReset().mockResolvedValue(undefined)
  vi.mocked(mailEnabled).mockReset().mockReturnValue(true)
  vi.mocked(useOpsWebhook).mockReset().mockReturnValue({ target: null, origin: null, disabledBy: 'unset' })
  await prisma.opsAlert.deleteMany()
  await prisma.accessToken.deleteMany()
  await prisma.project.deleteMany()
  await prisma.user.deleteMany()
})

describe('seuils', () => {
  it('disque : 1 Gio au moins, 5 % ensuite, 20 Gio au plus', () => {
    expect(isDiskLow({ free: DISK_LOW_BYTES - 1, total: 5 * GIB })).toBe(true)
    expect(isDiskLow({ free: 1.1 * GIB, total: 5 * GIB })).toBe(false)
    expect(isDiskLow({ free: 4 * GIB, total: 100 * GIB })).toBe(true)
    expect(isDiskLow({ free: 6 * GIB, total: 100 * GIB })).toBe(false)
    // 5 % de 4 To feraient 205 Gio.
    expect(isDiskLow({ free: 100 * GIB, total: 4096 * GIB })).toBe(false)
    expect(isDiskLow({ free: 19 * GIB, total: 4096 * GIB })).toBe(true)
  })

  it('disque : le volume le plus à l\'étroit, sans osciller autour du seuil', () => {
    const healthy = { roles: ['temp' as const], free: 50 * GIB, total: 100 * GIB }
    expect(judgeDisks([])).toEqual({ state: 'ok' })
    expect(judgeDisks([healthy])).toEqual({ state: 'ok' })
    expect(judgeDisks([healthy, { roles: ['storage', 'database'], free: 2 * GIB, total: 100 * GIB }])).toEqual({ state: 'firing', data: { roles: ['storage', 'database'], free: 2 * GIB, total: 100 * GIB } })
    expect(judgeDisks([{ roles: ['storage'], free: 5.5 * GIB, total: 100 * GIB }]).state).toBe('holding')
    expect(judgeDisks([{ roles: ['storage'], free: 6 * GIB, total: 100 * GIB }]).state).toBe('ok')
  })

  it('sondes, vidéos, webhooks et réponses 5xx', () => {
    expect([0, 1, 2, 3, 4].map(failures => judgeProbe(failures).state)).toEqual(['ok', 'holding', 'holding', 'firing', 'firing'])
    const queue = { queued: 4, running: 0, oldestSince: START }
    expect(judgeVideoQueue(queue, START + VIDEO_STUCK_MS - 1).state).toBe('ok')
    expect(judgeVideoQueue(queue, START + VIDEO_STUCK_MS)).toEqual({ state: 'firing', data: { queued: 4, since: '2026-12-23T08:00:00.000Z' } })
    expect(judgeVideoQueue({ ...queue, running: 1 }, START + DAY).state).toBe('ok')
    expect(judgeVideoQueue({ ...queue, oldestSince: null }, START).state).toBe('ok')
    expect([2, 3, 4, 5].map(failed => judgeVideoFailures(failed).state)).toEqual(['ok', 'holding', 'holding', 'firing'])
    expect([WEBHOOK_BACKLOG / 2, WEBHOOK_BACKLOG, WEBHOOK_BACKLOG + 1].map(queued => judgeWebhookBacklog(queued).state)).toEqual(['ok', 'holding', 'firing'])
    expect(judgeHttpErrors({ requests: 0, errors: 0 }).state).toBe('ok')
    // Peu de trafic : 19 erreurs ne suffisent pas à ouvrir ; beaucoup : 20 erreurs sur 2 000 non plus.
    expect(judgeHttpErrors({ requests: 19, errors: 19 }).state).toBe('holding')
    expect(judgeHttpErrors({ requests: 2000, errors: 20 }).state).toBe('ok')
    expect(judgeHttpErrors({ requests: 900, errors: 20 })).toEqual({ state: 'firing', data: { requests: 900, errors: 20, share: 0.022 } })
  })

  it('réponses 5xx comptées sur 10 minutes', () => {
    const counter = createHttpErrorCounter()
    counter.record(500, START)
    counter.record(200, START + 30_000)
    counter.record(503, START + 9 * MINUTE)
    expect(counter.read(START + 9 * MINUTE)).toEqual({ requests: 3, errors: 2 })
    expect(counter.read(START + 10 * MINUTE)).toEqual({ requests: 1, errors: 1 })
    // La case de la première minute resservie ne garde rien de l'ancienne.
    counter.record(200, START + 10 * MINUTE)
    expect(counter.read(START + 10 * MINUTE)).toEqual({ requests: 2, errors: 1 })
    expect(counter.read(START + 60 * MINUTE)).toEqual({ requests: 0, errors: 0 })
  })

  it('sonde : échec ou absence de réponse', async () => {
    expect(await probe(async () => 1, 1000)).toBe(true)
    expect(await probe(async () => Promise.reject(new Error('non')), 1000)).toBe(false)
    expect(await probe(() => new Promise(() => {}), 20)).toBe(false)
  })

  it('lecture bornée : résultat, erreur d\'origine, ou abandon', async () => {
    expect(await withDeadline(async () => 'lu', 1000)).toBe('lu')
    await expect(withDeadline(() => {
      throw new Error('refusé')
    }, 1000)).rejects.toThrow('refusé')
    await expect(withDeadline(() => new Promise(() => {}), 20)).rejects.toThrow('no answer after 20 ms')
  })

  it('volumes : un seul par système de fichiers, dossier absent ignoré', async () => {
    const disks = await readDisks([{ role: 'temp', path: tmpdir() }, { role: 'storage', path: join(tmpdir(), '.') }, { role: 'database', path: join(tmpdir(), 'surge-media-absent') }])
    expect(disks).toHaveLength(1)
    expect(disks[0]!.roles).toEqual(['temp', 'storage'])
    expect(disks[0]!.total).toBeGreaterThan(disks[0]!.free)
  })
})

describe('webhook d\'exploitation : réglage', () => {
  it('adresse et secret exigés ; origine seule affichée', () => {
    const url = 'http://10.0.0.5:5678/webhook/jeton-secret?k=1'
    expect(resolveOpsWebhook({ webhookUrl: '' }, false)).toEqual({ target: null, origin: null, disabledBy: 'unset' })
    expect(resolveOpsWebhook({ webhookUrl: url, webhookSecret: SECRET }, true)).toEqual({ target: null, origin: null, disabledBy: 'demo' })
    const warn = vi.fn()
    expect(resolveOpsWebhook({ webhookUrl: 'ftp://x', webhookSecret: SECRET }, false, warn).disabledBy).toBe('url_invalid')
    expect(resolveOpsWebhook({ webhookUrl: url }, false, warn)).toEqual({ target: null, origin: 'http://10.0.0.5:5678', disabledBy: 'secret_missing' })
    expect(resolveOpsWebhook({ webhookUrl: url, webhookSecret: 'whsec_court' }, false, warn).disabledBy).toBe('secret_invalid')
    expect(warn.mock.calls.map(([event]) => event)).toEqual(['ops.webhook.url_invalid', 'ops.webhook.secret_missing', 'ops.webhook.secret_invalid'])
    expect(resolveOpsWebhook({ webhookUrl: url, webhookSecret: SECRET }, false)).toEqual({ target: { url, secret: SECRET }, origin: 'http://10.0.0.5:5678', disabledBy: null })
  })
})

describe('ouverture, rappel, résolution', () => {
  const SUBSCRIBER: AlertSubscriber = { userId: 'u1', email: 'admin@example.com', locale: 'fr' }

  /** Un processus : conditions et réponse de la base choisies par le test, messages gardés. */
  function instance(options: Partial<AlertMonitorDeps> = {}) {
    const state = { verdicts: {} as OpsVerdicts, database: true, subscribers: [SUBSCRIBER], delivers: true }
    const sent: { kinds: string[], recipients: number }[] = []
    const send = async (notices: readonly Notice[], subscribers: readonly AlertSubscriber[]) => {
      sent.push({ kinds: notices.map(notice => `${notice.code} ${notice.kind}${notice.rank || ''}`), recipients: subscribers.length })
      return new Set(state.delivers ? notices.map(notice => notice.id) : [])
    }
    const monitor = createAlertMonitor({
      store: async () => prisma as never,
      databaseAnswers: async () => state.database,
      readLocal: async () => state.verdicts,
      readStored: async () => ({}),
      readSubscribers: async () => state.subscribers,
      channels: subscribers => ({ mail: subscribers.length > 0, webhook: false }),
      send,
      ...options,
    })
    return { state, sent, monitor, messages: () => sent.flatMap(item => item.kinds) }
  }
  const firing = (data = {}): OpsVerdict => ({ state: 'firing', data })
  const ok: OpsVerdict = { state: 'ok' }

  it('un message à l\'ouverture, un rappel par jour, un à la résolution', async () => {
    const { state, monitor, messages } = instance()
    state.verdicts = { 'disk.low': firing({ free: 10 }) }
    await monitor.run(START)
    expect(messages()).toEqual(['disk.low opened'])
    expect(monitor.active()['disk.low']).toBe(1)
    state.verdicts = { 'disk.low': firing({ free: 5 }) }
    for (let minute = 1; minute < 5; minute++) await monitor.run(START + minute * MINUTE)
    expect(messages()).toHaveLength(1)
    expect(await prisma.opsAlert.findMany()).toMatchObject([{ code: 'disk.low', openKey: 'disk.low', data: { free: 5 }, openedAt: new Date(START), seenAt: new Date(START + 4 * MINUTE), notifiedAt: new Date(START) }])
    await monitor.run(START + DAY)
    await monitor.run(START + 2 * DAY)
    expect(messages()).toEqual(['disk.low opened', 'disk.low reminder1', 'disk.low reminder2'])

    state.verdicts = { 'disk.low': ok }
    await monitor.run(START + 2 * DAY + MINUTE)
    expect(messages()).toHaveLength(3)
    await monitor.run(START + 2 * DAY + 2 * MINUTE)
    expect(messages().at(-1)).toBe('disk.low resolved')
    await monitor.run(START + 2 * DAY + 3 * MINUTE)
    expect(messages()).toHaveLength(4)
    expect(monitor.active()['disk.low']).toBe(0)
    expect(await prisma.opsAlert.findMany()).toMatchObject([{ openKey: null, resolvedAt: new Date(START + 2 * DAY + 2 * MINUTE), closedAt: new Date(START + 2 * DAY + 2 * MINUTE) }])
  })

  it('une évaluation saine isolée ou un état intermédiaire ne ferme rien', async () => {
    const { state, monitor, messages } = instance()
    const states: (OpsVerdict | null)[] = [firing(), ok, firing(), ok, { state: 'holding' }, ok, null, firing()]
    for (const [minute, verdict] of states.entries()) {
      state.verdicts = { 'http.errors': verdict }
      await monitor.run(START + minute * MINUTE)
    }
    expect(messages()).toEqual(['http.errors opened'])
    // Sans alerte ouverte, l'état intermédiaire n'en ouvre pas.
    state.verdicts = { 'video.failures': { state: 'holding' } }
    await monitor.run(START + HOUR)
    expect(await prisma.opsAlert.count({ where: { code: 'video.failures' } })).toBe(0)
  })

  it('plusieurs alertes au même passage : un seul envoi', async () => {
    const { state, monitor, sent } = instance()
    state.verdicts = { 'disk.low': firing(), 'storage.unreachable': firing() }
    await monitor.run(START)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.kinds.sort()).toEqual(['disk.low opened', 'storage.unreachable opened'])
  })

  it('deux instances : une seule alerte, un seul message à chaque étape', async () => {
    const a = instance()
    const b = instance()
    const both = async (at: number) => Promise.all([a.monitor.run(at), b.monitor.run(at)])
    a.state.verdicts = b.state.verdicts = { 'storage.unreachable': firing() }
    await both(START)
    await both(START + MINUTE)
    await both(START + DAY)
    // `b` ne voit plus rien, `a` si : l'alerte reste ouverte.
    b.state.verdicts = { 'storage.unreachable': ok }
    for (let minute = 1; minute <= 4; minute++) await both(START + DAY + minute * MINUTE)
    expect(await prisma.opsAlert.count({ where: { resolvedAt: null } })).toBe(1)
    a.state.verdicts = { 'storage.unreachable': ok }
    for (let minute = 5; minute <= 8; minute++) await both(START + DAY + minute * MINUTE)
    expect([...a.messages(), ...b.messages()].sort()).toEqual(['storage.unreachable opened', 'storage.unreachable reminder1', 'storage.unreachable resolved'])
    expect(await prisma.opsAlert.count()).toBe(1)
  })

  it('envoi en échec : repris à chaque passage, cinq fois au plus, puis au rappel', async () => {
    const { state, monitor, messages } = instance()
    state.verdicts = { 'disk.low': firing() }
    state.delivers = false
    for (let minute = 0; minute < NOTICE_MAX_ATTEMPTS + 3; minute++) await monitor.run(START + minute * MINUTE)
    expect(messages()).toEqual(Array.from({ length: NOTICE_MAX_ATTEMPTS }, () => 'disk.low opened'))
    state.delivers = true
    await monitor.run(START + DAY + NOTICE_MAX_ATTEMPTS * MINUTE)
    expect(messages().at(-1)).toBe('disk.low reminder1')
    expect(await prisma.opsAlert.findFirst()).toMatchObject({ failures: 0 })
  })

  it('personne à prévenir : rien n\'est réclamé ; un abonné tardif apprend l\'alerte encore ouverte', async () => {
    const { state, monitor, messages } = instance()
    state.subscribers = []
    state.verdicts = { 'disk.low': firing(), 'http.errors': firing() }
    await monitor.run(START)
    state.verdicts = { 'disk.low': firing(), 'http.errors': ok }
    for (let minute = 1; minute < 4; minute++) await monitor.run(START + minute * MINUTE)
    expect(messages()).toEqual([])
    state.subscribers = [SUBSCRIBER]
    await monitor.run(START + HOUR)
    // Ouverte puis résolue sans que personne le sache : aucun message de résolution.
    expect(messages()).toEqual(['disk.low opened'])
  })

  it('base injoignable : message aux derniers abonnés connus, puis alerte écrite et résolue une seule fois', async () => {
    const a = instance()
    const b = instance()
    const both = async (at: number) => Promise.all([a.monitor.run(at), b.monitor.run(at)])
    await both(START)
    a.state.database = b.state.database = false
    a.state.subscribers = b.state.subscribers = []
    await both(START + MINUTE)
    await both(START + 2 * MINUTE)
    expect(a.sent).toEqual([])
    await both(START + 3 * MINUTE)
    await both(START + 4 * MINUTE)
    // Sans base partagée, chaque instance prévient, une fois.
    expect(a.sent).toEqual([{ kinds: ['database.unreachable opened'], recipients: 1 }])
    expect(b.sent).toEqual(a.sent)
    expect(a.monitor.active()['database.unreachable']).toBe(1)

    a.state.database = b.state.database = true
    a.state.subscribers = b.state.subscribers = [SUBSCRIBER]
    for (let minute = 5; minute <= 9; minute++) await both(START + minute * MINUTE)
    expect([...a.messages(), ...b.messages()].filter(message => message.endsWith('resolved'))).toEqual(['database.unreachable resolved'])
    expect(await prisma.opsAlert.findMany()).toMatchObject([{ code: 'database.unreachable', openedAt: new Date(START + MINUTE), openKey: null }])
  })

  it('base figée en pleine lecture : les passages suivants reprennent et préviennent', async () => {
    let frozen = false
    const { state, monitor, messages } = instance({ readStored: () => frozen ? new Promise(() => {}) : Promise.resolve({}) })
    await monitor.run(START)
    frozen = true
    void monitor.run(START + MINUTE)
    state.database = false
    expect(await monitor.run(START + 2 * MINUTE)).toBe(false)
    expect(messages()).toEqual([])
    for (let minute = 3; minute <= 6; minute++) await monitor.run(START + minute * MINUTE)
    expect(messages()).toEqual(['database.unreachable opened'])
  })

  it('une coupure brève de la base ne prévient personne', async () => {
    const { state, monitor, messages } = instance()
    for (const [minute, answers] of [true, false, false, true, false, false, true].entries()) {
      state.database = answers
      await monitor.run(START + minute * MINUTE)
    }
    expect(messages()).toEqual([])
    expect(await prisma.opsAlert.count()).toBe(0)
  })

  it('alertes résolues gardées 90 jours', async () => {
    const at = new Date(START)
    await prisma.opsAlert.createMany({ data: [
      { code: 'disk.low', openedAt: at, seenAt: at, resolvedAt: new Date(START - 91 * DAY) },
      { code: 'disk.low', openedAt: at, seenAt: at, resolvedAt: new Date(START - 89 * DAY) },
      { code: 'disk.low', openKey: 'disk.low', openedAt: new Date(START - 200 * DAY), seenAt: at },
    ] })
    expect(await purgeResolvedAlerts(prisma as never, at)).toBe(1)
    expect(await prisma.opsAlert.count()).toBe(2)
  })
})

describe('envois', () => {
  const notice = (over: Partial<OpsAlertNotice> = {}): OpsAlertNotice => ({
    kind: 'opened',
    id: 'a1',
    code: 'disk.low',
    data: { roles: ['storage', 'database'], free: 2 * GIB, total: 100 * GIB },
    openedAt: new Date(START),
    resolvedAt: null,
    rank: 0,
    ...over,
  })
  const site = 'https://media.example.com'

  it('un texte dans les deux langues pour chaque condition', () => {
    const codes = OPS_ALERT_CODES.filter((code): code is OperationsAlertCode => code !== 'credentials.expiring')
    for (const messages of [fr, en]) expect(Object.keys(messages.opsAlerts.codes)).toEqual(codes.map(opsAlertKey))
    for (const code of codes) {
      for (const locale of ['fr', 'en'] as const) {
        const { text, html } = opsAlertMail({ locale, to: 'a@example.com', site, notices: [notice({ code, data: { state: 'grace' } })] })
        expect(text + html).not.toMatch(/\{\w+\}|undefined|NaN/)
      }
    }
  })

  it('e-mail : objet, mesures, dates, liens', () => {
    const one = opsAlertMail({ locale: 'fr', to: 'a@example.com', site, notices: [notice()] })
    expect(one.subject).toBe('SurgeMedia, alerte : Espace disque faible')
    expect(one.text.replace(/\s/g, ' ')).toContain('2 Go libres sur 100 Go (stockage des médias et base SQLite).')
    expect(one.text).toContain(`${site}/admin/settings#monitoring`)
    expect(one.html).toContain('<html lang="fr">')

    const many = opsAlertMail({ locale: 'en', to: 'a@example.com', site: '', notices: [
      notice({ kind: 'resolved', id: 'a2', code: 'storage.unreachable', data: {}, resolvedAt: new Date(START + HOUR) }),
      notice(),
      notice({ id: 'a3', code: 'license.expiring', data: { state: 'expired', expiresAt: '2026-12-01T00:00:00.000Z' } }),
    ] })
    expect(many.subject).toBe('SurgeMedia: 2 alerts')
    expect(many.text).toMatch(/New[\s\S]*Low disk space[\s\S]*It expired on December 1, 2026[\s\S]*Resolved[\s\S]*Media storage unreachable/)
    // Adresse inconnue : aucun lien ; une alerte résolue ne répète pas le conseil.
    expect(many.text + many.html).not.toMatch(/https?:|Check that the volume/)
    expect(opsAlertMail({ locale: 'fr', to: 'a', site, notices: [notice({ kind: 'reminder', rank: 1 })] }).subject).toBe('SurgeMedia, toujours en cours : Espace disque faible')
  })

  it('phrase du webhook', () => {
    expect(opsMessage(notice({ code: 'http.errors', data: { errors: 40, requests: 1200, share: 0.033 } }), 'en')).toBe('Server errors. 40 5xx responses out of 1,200 in 10 minutes (3.3%).')
    expect(opsMessage(notice({ kind: 'resolved' }), 'fr')).toBe('Résolu : Espace disque faible.')
  })

  it('webhook signé, un message par alerte, sur un réseau interne ; e-mail refusé sans conséquence', async () => {
    const received: { headers: IncomingHttpHeaders, body: string }[] = []
    let status = 200
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() })
      res.writeHead(status).end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ops`
      vi.mocked(useOpsWebhook).mockReturnValue({ target: { url, secret: SECRET }, origin: url, disabledBy: null })
      vi.mocked(sendMail).mockRejectedValue(new Error('SMTP'))
      const subscriber: AlertSubscriber = { userId: 'u1', email: 'admin@example.com', locale: 'fr' }
      const notices = [notice(), notice({ id: 'a2', kind: 'reminder', rank: 3 }), notice({ id: 'a3', kind: 'resolved', resolvedAt: new Date(START + HOUR) })]
      expect([...await sendNotices(notices, [subscriber])].sort()).toEqual(['a1', 'a2', 'a3'])
      const messages = received.map(({ headers, body }) => {
        const [id, timestamp, signature] = ['webhook-id', 'webhook-timestamp', 'webhook-signature'].map(name => String(headers[name]))
        expect(webhookSignatureMatches(id!, Number(timestamp), body, signature!, SECRET)).toBe(true)
        return { id, ...JSON.parse(body) }
      }).sort((a, b) => a.id.localeCompare(b.id))
      expect(messages).toMatchObject([
        { id: 'ops_a1_opened', type: 'ops.alert.opened', timestamp: '2026-12-23T08:00:00.000Z', data: { reminder: false, site, alert: { id: 'a1', code: 'disk.low', resolvedAt: null, details: { free: 2 * GIB } } } },
        { id: 'ops_a2_reminder_3', type: 'ops.alert.opened', data: { reminder: true } },
        { id: 'ops_a3_resolved', type: 'ops.alert.resolved', timestamp: '2026-12-23T09:00:00.000Z', data: { alert: { resolvedAt: '2026-12-23T09:00:00.000Z' }, message: { fr: 'Résolu : Espace disque faible.' } } },
      ])

      status = 500
      expect((await sendNotices([notice()], [])).size).toBe(0)
      expect(await sendAlertTest(subscriber)).toEqual({ mail: { status: 'failed' }, webhook: { status: 'failed', httpStatus: 500, error: 'http_status' } })
      expect(JSON.parse(received.at(-1)!.body)).toMatchObject({ type: 'ops.alert.test', data: { site } })
    }
    finally {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
    vi.mocked(useOpsWebhook).mockReturnValue({ target: null, origin: null, disabledBy: 'unset' })
    vi.mocked(mailEnabled).mockReturnValue(false)
    expect(await sendAlertTest({ userId: 'u1', email: 'admin@example.com', locale: 'en' })).toEqual({ mail: { status: 'unavailable' }, webhook: { status: 'unavailable', httpStatus: null, error: null } })
  })

  it('abonnés : administrateurs actifs seulement', async () => {
    for (const [id, role, isActive] of [['a', 'ADMIN', true], ['b', 'EDITOR', true], ['c', 'ADMIN', false]] as const) {
      await prisma.user.create({ data: { id, email: `${id}@example.com`, role, isActive, opsAlerts: { create: { locale: 'en' } } } })
    }
    expect(await readSubscribers(prisma as never)).toEqual([{ userId: 'a', email: 'a@example.com', locale: 'en' }])
  })
})

describe('clés et jetons bientôt échus', () => {
  const created = new Date(START - 60 * DAY)
  const expiresIn = (days: number) => new Date(START + days * DAY)
  let token = 0
  const add = (data: Record<string, unknown>) => prisma.accessToken.create({ data: { name: 'Site', prefix: 'sm', tokenHash: `h${++token}`, scopes: '', createdAt: created, ...data } as never })
  const mails = () => vi.mocked(sendMail).mock.calls.map(([, message]) => message)

  beforeEach(async () => {
    for (const [id, locale, isActive] of [['owner', 'fr', true], ['other', 'en', true], ['gone', 'fr', false], ['dev', 'fr', true]] as const) await prisma.user.create({ data: { id, email: `${id}@example.com`, locale, isActive } })
    await prisma.project.create({ data: { id: 'p1', name: 'Boutique', slug: 'boutique', members: { create: [{ userId: 'owner', role: 'OWNER' }, { userId: 'gone', role: 'OWNER' }, { userId: 'dev', role: 'DEVELOPER' }] } } })
    await prisma.project.create({ data: { id: 'p2', name: 'Archive', slug: 'archive', archivedAt: created, members: { create: [{ userId: 'owner', role: 'OWNER' }] } } })
  })

  it('un message par personne à 7 jours, un second la veille, aucun à la fin', async () => {
    await add({ id: 'k1', type: 'SECRET', projectId: 'p1', name: 'Clé du site', expiresAt: expiresIn(6.9) })
    await add({ id: 't1', type: 'PERSONAL', userId: 'owner', name: 'Portable', expiresAt: expiresIn(6.5) })
    await add({ id: 't2', type: 'PERSONAL', userId: 'other', name: 'CI', expiresAt: expiresIn(6.9) })
    // Écartés : trop tôt, déjà remplacée, révoqué, créé pour trois jours, projet archivé, compte désactivé, clé publique.
    await add({ type: 'SECRET', projectId: 'p1', expiresAt: expiresIn(8) })
    await add({ type: 'SECRET', projectId: 'p1', expiresAt: expiresIn(3), replacedById: 'k1' })
    await add({ type: 'PERSONAL', userId: 'owner', expiresAt: expiresIn(3), revokedAt: created })
    await add({ type: 'PERSONAL', userId: 'owner', expiresAt: expiresIn(3), createdAt: new Date(START) })
    await add({ type: 'SECRET', projectId: 'p2', expiresAt: expiresIn(3) })
    await add({ type: 'PERSONAL', userId: 'gone', expiresAt: expiresIn(3) })
    await add({ type: 'PUBLISHABLE', projectId: 'p1', expiresAt: expiresIn(3) })

    expect(await notifyExpiringCredentials(prisma as never, new Date(START))).toBe(2)
    const [owner, other] = mails().sort((a, b) => b.to.localeCompare(a.to))
    expect(owner).toMatchObject({ to: 'owner@example.com', subject: 'SurgeMedia : 2 identifiants d\'API expirent bientôt' })
    expect(owner!.text).toContain('Clé secrète « Clé du site », projet « Boutique »')
    expect(owner!.text).toContain('https://media.example.com/admin/projects/p1/keys')
    expect(other).toMatchObject({ to: 'other@example.com', subject: 'SurgeMedia: “CI” expires soon' })

    for (let hour = 1; hour < 24 * 5; hour += 7) await notifyExpiringCredentials(prisma as never, new Date(START + hour * HOUR))
    // La clé trop lointaine au départ est entrée dans la fenêtre : un message de plus, pour elle seule.
    expect(mails()).toHaveLength(3)
    vi.mocked(sendMail).mockClear()
    await notifyExpiringCredentials(prisma as never, new Date(START + 6 * DAY))
    expect(mails().map(mail => mail.to).sort()).toEqual(['other@example.com', 'owner@example.com'])

    vi.mocked(sendMail).mockClear()
    await prisma.accessToken.update({ where: { id: 't2' }, data: { revokedAt: new Date(START) } })
    await notifyExpiringCredentials(prisma as never, new Date(START + 9 * DAY))
    expect(mails()).toEqual([])
    expect(await prisma.opsAlert.count({ where: { resolvedAt: null } })).toBe(0)
  })

  it('deux instances : un seul message ; envoi en échec repris au passage suivant ; sans SMTP, rien', async () => {
    await add({ type: 'PERSONAL', userId: 'owner', expiresAt: expiresIn(5) })
    vi.mocked(mailEnabled).mockReturnValue(false)
    expect(await notifyExpiringCredentials(prisma as never, new Date(START))).toBe(0)
    expect(await prisma.opsAlert.count()).toBe(0)
    vi.mocked(mailEnabled).mockReturnValue(true)
    vi.mocked(sendMail).mockRejectedValueOnce(new Error('SMTP'))
    expect(await notifyExpiringCredentials(prisma as never, new Date(START + HOUR))).toBe(0)
    const sent = await Promise.all([1, 2].map(() => notifyExpiringCredentials(prisma as never, new Date(START + 2 * HOUR))))
    expect(sent.sort()).toEqual([0, 1])
  })

  it('e-mail : noms échappés, sans lien si l\'adresse est inconnue', () => {
    const mail = credentialExpiringMail({ locale: 'fr', to: 'a@example.com', site: '', items: [{ type: 'secret', name: '<b>Clé</b>\nligne', project: { id: 'p1', name: 'A & B' }, expiresAt: new Date(START) }] })
    expect(mail.subject).toBe('SurgeMedia : « <b>Clé</b> ligne » expire bientôt')
    expect(mail.html).toContain('« &lt;b&gt;Clé&lt;/b&gt; ligne », projet « A &amp; B »')
    expect(mail.html).not.toContain('href=')
  })
})
