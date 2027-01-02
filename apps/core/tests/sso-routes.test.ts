import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import type { EventHandler, H3Event } from 'h3'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SsoSettings } from '#shared/schemas/sso'
import type { PrismaClient, User } from '../server/generated/prisma/client'
import { sendMail } from '../server/lib/mail/transport'
import { forgetSsoClient } from '../server/lib/sso/provider'
import { type AuthorizeOptions, CLIENT_ID, CLIENT_SECRET, FakeIdentityProvider } from './fixtures/identity-provider'
import { memoryDatabase } from './fixtures/sqlite'

/**
 * Routes du SSO de bout en bout (.claude/architecture-sso.md) : vraie application h3 avec les fonctions du serveur, base
 * SQLite en mémoire, faux fournisseur OpenID Connect et navigateur simulé (cookies). Seuls la session scellée de
 * nuxt-auth-utils, le hachage des mots de passe, la licence et l'envoi d'e-mails sont remplacés.
 */

vi.mock('nuxt/server', () => ({ deriveSecret: async (purpose: string) => `${purpose}:${'k'.repeat(40)}` }))
vi.mock('../server/lib/mail/transport', () => ({ mailEnabled: vi.fn(() => true), sendMail: vi.fn(async () => {}) }))

const SITE = 'http://localhost:3000'
interface Config {
  siteUrl: string
  session: object
  public: { trustedDeviceDays: number }
  mfa: { encryptionKey: string }
  sso: { clientSecret: string }
  bootstrapAdmin: { email: string, password: string }
}
/** Réponses JSON et données du journal, de forme libre. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any
const state = { licensed: true, demo: false, config: {} as Config }
let prisma: PrismaClient
let provider: FakeIdentityProvider
let server: Server
let base: string

beforeAll(async () => {
  prisma = await memoryDatabase() as unknown as PrismaClient
  provider = await new FakeIdentityProvider().listen()
  const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3') as typeof import('h3')
  const provide = (values: object) => {
    for (const [name, value] of Object.entries(values)) vi.stubGlobal(name, value)
  }
  provide(h3)
  provide({
    useRuntimeConfig: () => state.config,
    usePrisma: async () => prisma,
    demoEnabled: () => state.demo,
    useDemo: () => ({ enabled: state.demo }),
    licenseAllows: async () => state.licensed,
    readLicenseUsage: async () => (await prisma.setting.findUnique({ where: { key: 'testUsage' } }))?.value ?? null,
    licenseError: (statusCode: number, code: string, data = {}) => h3.createError({ statusCode, statusMessage: code, data: { code, ...data } }),
    isUniqueViolation: (error: { code?: string }) => error?.code === 'P2002',
    verifyUserPassword: async (hash: string, password: string) => hash === `hash:${password}`,
    verifyDummyPassword: async () => false,
  })
  const session = (event: H3Event) => h3.useSession(event, { name: 'surge-media-session', password: 's'.repeat(40), cookie: { path: '/', sameSite: 'lax', secure: false } })
  provide({
    getUserSession: async (event: H3Event) => (await session(event)).data,
    replaceUserSession: async (event: H3Event, data: object) => {
      const current = await session(event)
      await current.clear()
      await current.update(data)
    },
    clearUserSession: async (event: H3Event) => (await session(event)).clear(),
  })
  // Importés d'office par Nuxt : règles partagées, puis fonctions du serveur.
  for (const load of Object.values(import.meta.glob('../shared/utils/*.ts'))) provide(await load() as object)
  for (const name of ['rate-limit', 'auth', 'audit', 'sealed-cookie', 'access', 'projects', 'trusted-devices', 'users', 'password-tokens', 'mfa', 'sso']) {
    provide(await import(`../server/utils/${name}.ts`))
  }

  const router = h3.createRouter()
  const routes: [method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, load: () => Promise<{ default: EventHandler }>][] = [
    ['get', '/api/auth/sso', () => import('../server/api/auth/sso/index.get')],
    ['get', '/api/auth/sso/start', () => import('../server/api/auth/sso/start.get')],
    ['get', '/api/auth/sso/callback', () => import('../server/api/auth/sso/callback.get')],
    ['get', '/api/auth/sso/link', () => import('../server/api/auth/sso/link.get')],
    ['post', '/api/auth/sso/link', () => import('../server/api/auth/sso/link.post')],
    ['delete', '/api/auth/sso/link', () => import('../server/api/auth/sso/link.delete')],
    ['get', '/api/auth/mfa', () => import('../server/api/auth/mfa/index.get')],
    ['get', '/api/admin/status', () => import('../server/api/admin/status.get')],
    ['post', '/api/auth/login', () => import('../server/api/auth/login.post')],
    ['post', '/api/auth/logout', () => import('../server/api/auth/logout.post')],
    ['post', '/api/auth/confirm-password', () => import('../server/api/auth/confirm-password.post')],
    ['get', '/api/admin/sso', () => import('../server/api/admin/sso/index.get')],
    ['put', '/api/admin/sso', () => import('../server/api/admin/sso/index.put')],
    ['delete', '/api/admin/sso', () => import('../server/api/admin/sso/index.delete')],
    ['post', '/api/admin/sso/test', () => import('../server/api/admin/sso/test.post')],
    ['post', '/api/admin/users', () => import('../server/api/admin/users/index.post')],
    ['get', '/api/admin/users/:id', () => import('../server/api/admin/users/[id].get')],
    ['patch', '/api/admin/users/:id', () => import('../server/api/admin/users/[id].patch')],
    ['delete', '/api/admin/users/:id/sso', () => import('../server/api/admin/users/[id]/sso.delete')],
    ['post', '/api/admin/users/:id/password-link', () => import('../server/api/admin/users/[id]/password-link.post')],
  ]
  for (const [method, path, load] of routes) router[method](path, (await load()).default)
  router.get('/whoami', h3.eventHandler(async event => ({ id: (await requireAuth(event)).id })))
  router.post('/sensitive', h3.eventHandler(async event => ({ id: (await requireRecentPassword(event)).id })))
  const app = h3.createApp()
  app.use(router)
  server = createServer(h3.toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await provider.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await prisma.$disconnect()
})

beforeEach(async () => {
  state.licensed = true
  state.demo = false
  state.config = {
    siteUrl: SITE, session: { cookie: { secure: false } }, public: { trustedDeviceDays: 30 },
    mfa: { encryptionKey: Buffer.alloc(32, 3).toString('base64') }, sso: { clientSecret: '' }, bootstrapAdmin: { email: '', password: '' },
  }
  provider.discovery = {}
  forgetSsoClient()
  vi.mocked(sendMail).mockClear()
  for (const method of ['warn', 'info', 'log', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  await prisma.auditEvent.deleteMany()
  await prisma.user.deleteMany()
  await prisma.setting.deleteMany()
})

// ─── Navigateur simulé ───────────────────────────────────────────────────────

interface Reply { status: number, body: Json, location: string, cookies: string[] }

class Browser {
  private jar = new Map<string, string>()

  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const response = await fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: { 'cookie': [...this.jar].map(([name, value]) => `${name}=${value}`).join('; '), 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const cookies = response.headers.getSetCookie()
    for (const cookie of cookies) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!
      if (!value || /max-age=0|expires=Thu, 01 Jan 1970/i.test(cookie)) this.jar.delete(name!)
      else this.jar.set(name!, value)
    }
    const text = await response.text()
    return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text, location: response.headers.get('location') ?? '', cookies }
  }

  get = (path: string, headers?: Record<string, string>) => this.send('GET', path, undefined, headers)

  /** Passage chez le fournisseur, puis retour. */
  async through(authorization: string, options: AuthorizeOptions = {}): Promise<Reply> {
    const back = provider.authorize(authorization, options)
    return this.get(`/api/auth/sso/callback${back.search}`)
  }

  async sso(options: AuthorizeOptions = {}, query = ''): Promise<Reply> {
    return this.through((await this.get(`/api/auth/sso/start${query}`)).location, options)
  }

  login = (email: string, password = 'secret') => this.send('POST', '/api/auth/login', { email, password })
}

const code = (reply: Reply) => reply.body?.data?.code
const seconds = () => Math.floor(Date.now() / 1000)
const jane = (extra: object = {}) => ({ claims: { sub: 'jane', email: 'jane@example.com', email_verified: true, ...extra } })

const settings = (change: Partial<SsoSettings> = {}): SsoSettings => ({
  enabled: true, name: 'Example', issuer: provider.issuer, clientId: CLIENT_ID, secretExpiresAt: null, scopes: [], domains: ['example.com'], trustEmails: false,
  autoCreate: false, groupsClaim: '', createGroups: [], roleMode: 'manual', roleMapping: [], reauth: 'login', passwordLogin: 'all', ...change,
})

/** SSO déjà réglé, essayé et activé ; secret donné par l'environnement. */
async function activate(change: Partial<SsoSettings> = {}) {
  state.config.sso.clientSecret = CLIENT_SECRET
  const value = { ...settings(change), secret: null, testedAt: new Date().toISOString() }
  await prisma.setting.upsert({ where: { key: 'sso' }, create: { key: 'sso', value }, update: { value } })
}

const createUser = (data: Partial<User> = {}) => prisma.user.create({ data: { email: 'jane@example.com', role: 'EDITOR', passwordHash: 'hash:secret', ...data } })
const createAdmin = (data: Partial<User> = {}) => createUser({ email: 'root@example.com', role: 'ADMIN', ...data })
const audit = async () => (await prisma.auditEvent.findMany({ orderBy: [{ at: 'asc' }, { id: 'asc' }] })).map(entry => ({ action: entry.action, data: entry.data as Json }))

// ─── Connexion ───────────────────────────────────────────────────────────────

describe('connexion', () => {
  it('reliée par l\'adresse, page demandée retrouvée, session liée à l\'identité, journal', async () => {
    const user = await createUser()
    await activate()
    const browser = new Browser()
    await expect(browser.get('/api/auth/sso')).resolves.toMatchObject({ body: { active: true, name: 'Example', passwordLogin: 'all' } })
    const reply = await browser.sso(jane(), '?redirect=/admin/media/42')
    expect([reply.status, reply.location]).toEqual([302, '/admin/media/42'])
    await expect(browser.get('/whoami')).resolves.toMatchObject({ body: { id: user.id } })
    const [session] = await prisma.session.findMany({ include: { identity: true } })
    expect(session!.identity?.userId).toBe(user.id)
    expect((await audit()).map(entry => [entry.action, entry.data.by])).toEqual([['user.sso_linked', 'sso']])
  })

  it('cookie du parcours : scellé, HTTP-only, Lax, limité à ces routes, effacé au retour', async () => {
    await activate()
    const start = await new Browser().get('/api/auth/sso/start')
    expect(start.cookies).toHaveLength(1)
    expect(start.cookies[0]).toMatch(/^surge-media-sso=.*Path=\/api\/auth\/sso.*HttpOnly.*SameSite=Lax/i)
    expect(new URL(start.location).searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/sso/callback`)
  })

  it('retour rejoué, forgé, sans cookie ou venu d\'un autre navigateur : refusé', async () => {
    await createUser()
    await activate()
    const browser = new Browser()
    const back = provider.authorize((await browser.get('/api/auth/sso/start')).location, jane())
    const callback = `/api/auth/sso/callback${back.search}`
    await expect(new Browser().get(callback)).resolves.toMatchObject({ location: '/login?sso=expired' })
    await expect(browser.get(callback)).resolves.toMatchObject({ location: '/admin' })
    await expect(browser.get(callback)).resolves.toMatchObject({ location: '/login?sso=expired' })
    const other = new Browser()
    await other.get('/api/auth/sso/start')
    await expect(other.get(callback)).resolves.toMatchObject({ location: '/login?sso=expired' })
    await expect(other.get('/whoami')).resolves.toMatchObject({ status: 401 })
  })

  it('autre compte : le fournisseur redemande qui se connecte, page demandée gardée', async () => {
    await createUser()
    await activate()
    const browser = new Browser()
    const start = async (query: string) => (await browser.get(`/api/auth/sso/start${query}`)).location
    expect(new URL(await start('')).searchParams.has('prompt')).toBe(false)
    expect(new URL(await start('?switchAccount=peut-être')).searchParams.has('prompt')).toBe(false)
    const authorization = await start('?redirect=/admin/tags&switchAccount=true')
    expect(new URL(authorization).searchParams.get('prompt')).toBe('login')
    await expect(browser.through(authorization, jane())).resolves.toMatchObject({ location: '/admin/tags' })
  })

  it('déconnexion : dit si la session venait du fournisseur, qui garde la sienne', async () => {
    await createUser()
    await activate()
    const browser = new Browser()
    await browser.sso(jane())
    await expect(browser.send('POST', '/api/auth/logout')).resolves.toMatchObject({ body: { loggedOut: true, providerSession: true } })
    await expect(browser.get('/whoami')).resolves.toMatchObject({ status: 401 })
    await browser.login('jane@example.com')
    await expect(browser.send('POST', '/api/auth/logout')).resolves.toMatchObject({ body: { loggedOut: true, providerSession: false } })
    await expect(new Browser().send('POST', '/api/auth/logout')).resolves.toMatchObject({ body: { loggedOut: true, providerSession: false } })
  })

  it('refus : code connu dans l\'adresse, page demandée gardée, aucune session', async () => {
    await activate()
    const browser = new Browser()
    await expect(browser.sso(jane(), '?redirect=/admin/tags')).resolves.toMatchObject({ location: '/login?sso=no_account&redirect=%2Fadmin%2Ftags' })
    await expect(browser.sso({ error: 'access_denied' })).resolves.toMatchObject({ location: '/login?sso=denied' })
    await expect(browser.sso({ ...jane(), defect: 'signature' })).resolves.toMatchObject({ location: '/login?sso=provider_error' })
    await expect(browser.sso(jane(), '?redirect=https://evil.example')).resolves.toMatchObject({ location: '/login?sso=no_account' })
    await expect(prisma.session.count()).resolves.toBe(0)
  })

  it('journal du serveur : raison précise, ni adresse e-mail ni identifiant', async () => {
    await createUser({ role: 'ADMIN' })
    await activate()
    await new Browser().sso(jane())
    const lines = JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls, ...vi.mocked(console.log).mock.calls])
    expect(lines).toContain('admin_account')
    expect(lines).not.toMatch(/jane/)
  })

  it('arrêté, sans licence, en démo ou sans adresse du site : aucun départ', async () => {
    const start = async () => (await new Browser().get('/api/auth/sso/start')).location
    expect(await start()).toBe('/login?sso=unavailable')
    await activate({ enabled: false })
    expect(await start()).toBe('/login?sso=unavailable')
    await activate()
    state.licensed = false
    expect(await start()).toBe('/login?sso=unavailable')
    await expect(new Browser().get('/api/auth/sso')).resolves.toMatchObject({ body: { active: false, name: null, passwordLogin: 'all' } })
    // Évaluation déclarée : tout est permis, sans clé.
    await prisma.setting.create({ data: { key: 'testUsage', value: { usage: 'evaluation' } } })
    expect(await start()).toContain(provider.issuer)
    state.config.siteUrl = ''
    expect(await start()).toBe('/login?sso=unavailable')
    state.config.siteUrl = SITE
    state.demo = true
    expect(await start()).toBe('/login?sso=unavailable')
  })
})

// ─── Actions sensibles ───────────────────────────────────────────────────────

describe('confirmation d\'une action sensible', () => {
  async function signedIn(change: Partial<SsoSettings> = {}, claims: object = {}) {
    const user = await createUser({ passwordHash: null })
    await activate(change)
    const browser = new Browser()
    await browser.sso(jane(claims))
    return { user, browser }
  }

  it('connexion silencieuse : confirmation demandée ; saisie récente chez le fournisseur : reconnue', async () => {
    const { browser } = await signedIn()
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 403 })
    await browser.sso(jane({ auth_time: seconds() - 3600 }))
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 403 })
    await browser.sso(jane({ auth_time: seconds() - 5 }))
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 200 })
    // Date dans le futur : ne vaut rien.
    await browser.sso(jane({ auth_time: seconds() + 3600 }))
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 403 })
  })

  it('nouvelle saisie prouvée par auth_time, avec la même identité', async () => {
    const { browser } = await signedIn()
    const confirm = (claims: object) => browser.sso(jane(claims), '?purpose=confirm')
    await expect(confirm({})).resolves.toMatchObject({ location: '/sso/done?sso=reauth_unproven' })
    await expect(confirm({ auth_time: seconds() - 600 })).resolves.toMatchObject({ location: '/sso/done?sso=reauth_unproven' })
    await expect(confirm({ sub: 'someone-else', auth_time: seconds() })).resolves.toMatchObject({ location: '/sso/done?sso=identity_mismatch' })
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 403 })
    // Ce que lit la boîte de confirmation au retour sur la page, si le message de la fenêtre s'est perdu.
    await expect(browser.get('/api/auth/sso/link')).resolves.toMatchObject({ body: { confirm: { password: false, sso: true, done: false } } })
    await expect(confirm({ auth_time: seconds() })).resolves.toMatchObject({ location: '/sso/done?sso=confirmed' })
    await expect(browser.send('POST', '/sensitive')).resolves.toMatchObject({ status: 200 })
    await expect(browser.get('/api/auth/sso/link')).resolves.toMatchObject({ body: { confirm: { done: true } } })
    await expect(browser.get('/api/auth/mfa')).resolves.toMatchObject({ body: { enabled: false, passwordLogin: false } })
    await expect(prisma.session.count()).resolves.toBe(1)
  })

  it('simple passage accepté si l\'administrateur l\'a choisi ; appareil de confiance', async () => {
    const { user, browser } = await signedIn({ reauth: 'round_trip' })
    await expect(browser.sso(jane(), '?purpose=confirm&trustDevice=true')).resolves.toMatchObject({ location: '/sso/done?sso=confirmed' })
    await expect(prisma.trustedDevice.findMany()).resolves.toMatchObject([{ userId: user.id, secondFactorAt: null }])
  })

  it('jamais lancée par un autre site, ni sans session ; session fermée ou changée pendant le parcours', async () => {
    const { browser } = await signedIn()
    await expect(browser.get('/api/auth/sso/start?purpose=confirm', { 'sec-fetch-site': 'cross-site' })).resolves.toMatchObject({ status: 403 })
    await expect(new Browser().get('/api/auth/sso/start?purpose=confirm')).resolves.toMatchObject({ location: '/sso/done?sso=signed_out' })
    const start = await browser.get('/api/auth/sso/start?purpose=confirm')
    await prisma.session.deleteMany()
    await expect(browser.through(start.location, jane({ auth_time: seconds() }))).resolves.toMatchObject({ location: '/sso/done?sso=signed_out' })
  })
})

// ─── Mon compte ──────────────────────────────────────────────────────────────

describe('relier et délier son compte', () => {
  it('administrateur relié par lui-même, avec une autre adresse chez le fournisseur', async () => {
    const admin = await createAdmin()
    await activate()
    const browser = new Browser()
    await browser.login('root@example.com')
    const { body } = await browser.send('POST', '/api/auth/sso/link')
    await expect(browser.through(body.url, jane())).resolves.toMatchObject({ location: '/admin/account?sso=linked' })
    await expect(browser.get('/api/auth/sso/link')).resolves.toMatchObject({ body: { active: true, identity: { email: 'jane@example.com' }, canUnlink: true, confirm: { password: true, sso: true } } })
    expect(code(await browser.send('POST', '/api/auth/sso/link'))).toBe('SSO_ALREADY_LINKED')
    await expect(new Browser().sso(jane())).resolves.toMatchObject({ location: '/admin' })
    expect((await audit())[0]).toMatchObject({ action: 'user.sso_linked', data: { by: 'self' } })

    await expect(browser.send('DELETE', '/api/auth/sso/link')).resolves.toMatchObject({ body: { linked: false } })
    await expect(browser.get('/whoami')).resolves.toMatchObject({ body: { id: admin.id } })
    expect(code(await browser.send('DELETE', '/api/auth/sso/link'))).toBe('SSO_NOT_LINKED')
  })

  it('identité déjà reliée à un autre compte : refusée', async () => {
    await createUser()
    await createAdmin()
    await activate()
    await new Browser().sso(jane())
    const browser = new Browser()
    await browser.login('root@example.com')
    const { body } = await browser.send('POST', '/api/auth/sso/link')
    await expect(browser.through(body.url, jane())).resolves.toMatchObject({ location: '/admin/account?sso=identity_taken' })
  })

  it('seul moyen de connexion : impossible à retirer soi-même, possible par un administrateur', async () => {
    const user = await createUser({ passwordHash: null })
    await createAdmin()
    await activate()
    const browser = new Browser()
    await browser.sso(jane({ auth_time: seconds() }))
    expect(code(await browser.send('DELETE', '/api/auth/sso/link'))).toBe('SSO_ONLY_METHOD')

    const admin = new Browser()
    await admin.login('root@example.com')
    await expect(admin.send('DELETE', `/api/admin/users/${user.id}/sso`)).resolves.toMatchObject({ status: 200 })
    await expect(browser.get('/whoami')).resolves.toMatchObject({ status: 401 })
    expect(code(await admin.send('DELETE', `/api/admin/users/${user.id}/sso`))).toBe('SSO_NOT_LINKED')
  })
})

// ─── Réglages ────────────────────────────────────────────────────────────────

describe('réglages', () => {
  async function administrator() {
    const user = await createAdmin()
    const browser = new Browser()
    await browser.login('root@example.com')
    return { user, browser, save: (change: object = {}) => browser.send('PUT', '/api/admin/sso', { ...settings(), ...change }) }
  }
  const runTest = async (browser: Browser, options: AuthorizeOptions = jane()) => browser.through((await browser.send('POST', '/api/admin/sso/test')).body.url, options)

  it('enregistrer, essayer, activer ; secret jamais rendu ni gardé en clair', async () => {
    const { user, browser, save } = await administrator()
    expect(code(await save({ clientSecret: CLIENT_SECRET }))).toBe('SSO_TEST_REQUIRED')
    const saved = await save({ enabled: false, clientSecret: CLIENT_SECRET })
    expect(saved.body).toMatchObject({ active: false, unavailable: 'disabled', redirectUri: `${SITE}/api/auth/sso/callback`, secret: { source: 'database', readable: true } })
    expect(JSON.stringify(saved.body) + JSON.stringify(await prisma.setting.findMany())).not.toContain(CLIENT_SECRET)

    await expect(runTest(browser)).resolves.toMatchObject({ location: '/admin/settings?sso=tested' })
    const { body } = await browser.get('/api/admin/sso')
    expect(body.test).toMatchObject({ ok: true, email: 'jane@example.com', emailTrusted: true, outcome: { action: 'refuse', code: 'no_account' } })
    expect(body.test.userId).toBeUndefined()
    // L'essai n'ouvre pas de session et ne crée ni compte ni lien.
    await expect(browser.get('/whoami')).resolves.toMatchObject({ body: { id: user.id } })
    expect([await prisma.user.count(), await prisma.userIdentity.count()]).toEqual([1, 0])

    await expect(save()).resolves.toMatchObject({ body: { active: true, unavailable: null } })
    const entries = (await audit()).filter(entry => entry.action === 'settings.updated')
    expect(entries.map(entry => entry.data.fields)).toEqual([expect.arrayContaining(['issuer', 'clientSecret']), ['enabled']])
    expect(JSON.stringify(entries)).not.toContain(CLIENT_SECRET)
  })

  it('essai raté : raison montrée, activation toujours refusée', async () => {
    const { browser, save } = await administrator()
    await save({ enabled: false, clientSecret: 'wrong' })
    await runTest(browser)
    await expect(browser.get('/api/admin/sso')).resolves.toMatchObject({ body: { test: { ok: false, failure: { reason: 'client_refused', detail: 'invalid_client' } }, testedAt: null } })
    expect(code(await save())).toBe('SSO_TEST_REQUIRED')
  })

  it('autre fournisseur : le secret enregistré est oublié, un nouvel essai est exigé', async () => {
    const { browser, save } = await administrator()
    await save({ enabled: false, clientSecret: CLIENT_SECRET })
    await runTest(browser)
    await save()
    const moved = await save({ clientId: 'other' })
    expect([code(moved), moved.body.data.reason]).toEqual(['SSO_UNAVAILABLE', 'secret_missing'])
    await expect(save({ clientId: 'other', enabled: false })).resolves.toMatchObject({ body: { unavailable: 'secret_missing', testedAt: null } })
    // Renouveler le secret d'un SSO en service ne l'interrompt pas.
    await save({ enabled: false, clientSecret: CLIENT_SECRET })
    await runTest(browser)
    await save()
    await expect(save({ clientSecret: 'rotated' })).resolves.toMatchObject({ body: { active: true } })
  })

  it('empêchements : clé de chiffrement, licence, adresse, confirmation, droits', async () => {
    const { browser, save } = await administrator()
    state.config.mfa.encryptionKey = ''
    expect(code(await save({ enabled: false, clientSecret: CLIENT_SECRET }))).toBe('SSO_ENCRYPTION_KEY_MISSING')
    state.config.sso.clientSecret = CLIENT_SECRET
    await save({ enabled: false })
    await runTest(browser)
    state.licensed = false
    expect(code(await save())).toBe('LICENSE_REQUIRED')
    state.licensed = true
    state.config.siteUrl = 'https://media.example.com'
    expect(code(await save())).toBe('SSO_ISSUER_INSECURE')
    state.config.siteUrl = SITE
    await prisma.session.updateMany({ data: { passwordVerifiedAt: new Date(0) } })
    expect(code(await save())).toBe('REAUTH_REQUIRED')
    expect(code(await browser.send('POST', '/api/admin/sso/test'))).toBe('REAUTH_REQUIRED')
    expect(code(await browser.send('DELETE', '/api/admin/sso'))).toBe('REAUTH_REQUIRED')
    await createUser()
    const editor = new Browser()
    await editor.login('jane@example.com')
    for (const [method, path] of [['GET', '/api/admin/sso'], ['PUT', '/api/admin/sso'], ['DELETE', '/api/admin/sso'], ['POST', '/api/admin/sso/test']] as const) {
      await expect(editor.send(method, path, method === 'GET' ? undefined : {})).resolves.toMatchObject({ status: 403 })
      await expect(new Browser().send(method, path, method === 'GET' ? undefined : {})).resolves.toMatchObject({ status: 401 })
    }
  })

  it('effacer : mot de passe rendu à tous, liens gardés', async () => {
    const { browser } = await administrator()
    await createUser()
    await activate()
    await new Browser().sso(jane())
    await expect(browser.send('DELETE', '/api/admin/sso')).resolves.toMatchObject({ body: { active: false, unavailable: 'not_configured', settings: null } })
    await expect(prisma.userIdentity.count()).resolves.toBe(1)
  })
})

// ─── Mot de passe réservé aux comptes de secours ─────────────────────────────

describe('mot de passe réservé aux comptes de secours', () => {
  /** Administrateur relié, compte de secours avec double authentification, restriction active. */
  async function restricted() {
    const admin = await createAdmin()
    const emergency = await createAdmin({ email: 'rescue@example.com', emergencyLogin: true, mfaSecret: 'sealed' })
    await activate({ passwordLogin: 'emergency' })
    const browser = new Browser()
    state.licensed = false
    await browser.login('root@example.com')
    state.licensed = true
    return { admin, emergency, browser }
  }

  it('écrans : fiche des comptes, invitation et tableau de bord disent si le mot de passe sert', async () => {
    const { admin, emergency, browser } = await restricted()
    await expect(browser.get(`/api/admin/users/${admin.id}`)).resolves.toMatchObject({ body: { signIn: { provider: 'Example', active: true, passwordAllowed: false } } })
    await expect(browser.get(`/api/admin/users/${emergency.id}`)).resolves.toMatchObject({ body: { signIn: { passwordAllowed: true }, user: { emergencyLogin: true } } })
    await expect(browser.get('/api/admin/status')).resolves.toMatchObject({ body: { sso: { enabled: true, active: true, unavailable: null, secretDaysLeft: null } } })
    state.licensed = false
    await expect(browser.get(`/api/admin/users/${admin.id}`)).resolves.toMatchObject({ body: { signIn: { active: false, passwordAllowed: true } } })
    await expect(browser.get('/api/admin/status')).resolves.toMatchObject({ body: { sso: { enabled: true, active: false, unavailable: 'license' } } })
    await expect(browser.get('/api/admin/sso')).resolves.toMatchObject({ body: { licensed: false } })
  })

  it('refusé aux autres comptes, comme un mauvais mot de passe ; rendu si la licence ne couvre plus le SSO', async () => {
    await restricted()
    const refused = await new Browser().login('root@example.com')
    const wrong = await new Browser().login('rescue@example.com', 'wrong')
    expect([refused.status, refused.body.statusMessage]).toEqual([wrong.status, wrong.body.statusMessage])
    await expect(new Browser().login('rescue@example.com')).resolves.toMatchObject({ status: 200, body: { mfa: 'code' } })
    state.licensed = false
    await expect(new Browser().login('root@example.com')).resolves.toMatchObject({ status: 200, body: { user: { email: 'root@example.com' } } })
  })

  it('activation : mon compte relié et un compte de secours utilisable exigés', async () => {
    await createAdmin()
    await activate()
    const browser = new Browser()
    await browser.login('root@example.com')
    const restrict = () => browser.send('PUT', '/api/admin/sso', settings({ passwordLogin: 'emergency' }))
    expect(code(await restrict())).toBe('SSO_SELF_NOT_LINKED')
    await browser.through((await browser.send('POST', '/api/auth/sso/link')).body.url, jane())
    expect(code(await restrict())).toBe('SSO_EMERGENCY_REQUIRED')
    const rescue = await createAdmin({ email: 'rescue@example.com', emergencyLogin: true })
    // Sans double authentification, il ne compte pas encore.
    expect(code(await restrict())).toBe('SSO_EMERGENCY_REQUIRED')
    await prisma.user.update({ where: { id: rescue.id }, data: { mfaSecret: 'sealed' } })
    await expect(restrict()).resolves.toMatchObject({ body: { active: true, settings: { passwordLogin: 'emergency' }, accounts: { emergency: 1 } } })
  })

  it('double authentification imposée au compte de secours ; sa connexion est signalée à tous les administrateurs', async () => {
    const { emergency } = await restricted()
    await prisma.user.update({ where: { id: emergency.id }, data: { mfaSecret: null } })
    await expect(new Browser().login('rescue@example.com')).resolves.toMatchObject({ body: { mfa: 'setup' } })
    state.config.mfa.encryptionKey = ''
    await expect(new Browser().login('rescue@example.com')).resolves.toMatchObject({ body: { user: { id: emergency.id } } })
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2))
    expect((await audit()).at(-1)).toMatchObject({ action: 'user.emergency_login', data: { label: 'rescue@example.com' } })
  })

  it('dernier compte de secours gardé, même s\'il est le seul administrateur', async () => {
    const { admin, emergency, browser } = await restricted()
    const change = (body: object) => browser.send('PATCH', `/api/admin/users/${emergency.id}`, body)
    for (const body of [{ emergencyLogin: false }, { role: 'EDITOR' }, { isActive: false }]) expect(code(await change(body)), JSON.stringify(body)).toBe('SSO_EMERGENCY_LAST')
    const self = await prisma.user.update({ where: { id: admin.id }, data: { emergencyLogin: true } })
    await prisma.user.delete({ where: { id: emergency.id } })
    expect(code(await browser.send('PATCH', `/api/admin/users/${self.id}`, { emergencyLogin: false }))).toBe('SSO_EMERGENCY_LAST')
  })

  it('invitations et liens de mot de passe', async () => {
    const { browser } = await restricted()
    const invite = (body: object) => browser.send('POST', '/api/admin/users', { role: 'EDITOR', ...body })
    const invited = await invite({ email: 'jane@example.com' })
    expect([invited.status, invited.body.invitation]).toEqual([201, null])
    expect(code(await invite({ email: 'jane@other.example' }))).toBe('SSO_INVITATION_UNREACHABLE')
    expect(code(await invite({ email: 'boss@example.com', role: 'ADMIN' }))).toBe('SSO_INVITATION_UNREACHABLE')
    expect(code(await browser.send('POST', `/api/admin/users/${invited.body.user.id}/password-link`, {}))).toBe('SSO_PASSWORD_RESTRICTED')
    await expect(new Browser().sso(jane())).resolves.toMatchObject({ location: '/admin' })
  })

  it('un mot de passe qui n\'ouvre plus de session ne confirme rien', async () => {
    const { browser } = await restricted()
    await expect(browser.send('POST', '/api/auth/confirm-password', { password: 'secret' })).resolves.toMatchObject({ status: 422 })
  })
})

describe('rôle donné par le fournisseur', () => {
  it('appliqué et journalisé ; impossible à changer dans SurgeMedia', async () => {
    const user = await createUser()
    await createAdmin()
    await activate({ groupsClaim: 'groups', roleMode: 'claim', roleMapping: [{ value: 'viewers', role: 'MANAGER' }] })
    await expect(new Browser().sso(jane({ groups: ['viewers'] }))).resolves.toMatchObject({ location: '/admin' })
    expect((await audit()).at(-1)).toMatchObject({ action: 'user.updated', data: { by: 'sso', changes: { role: { from: 'EDITOR', to: 'MANAGER' } } } })
    const admin = new Browser()
    await admin.login('root@example.com')
    expect(code(await admin.send('PATCH', `/api/admin/users/${user.id}`, { role: 'EDITOR' }))).toBe('SSO_ROLE_MANAGED')
    await expect(new Browser().sso(jane({ groups: ['other'] }))).resolves.toMatchObject({ location: '/login?sso=no_role' })
  })
})
