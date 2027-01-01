import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInit, runReset, type CliContext } from '../cli/database'
import { runDemoRestore, runDemoSnapshot } from '../cli/demo'
import { createTranslator } from '../cli/i18n'
import { answerTo, NO_ANSWER } from '../cli/lib/prompt'
import { runLicenseClockReset } from '../cli/license'
import { runSsoDisable } from '../cli/sso'
import { runStatsPurge } from '../cli/stats'
import { initUsageStep } from '../cli/usage'
import { runMfaReset, runPasswordLink } from '../cli/user'
import type { PrismaClient } from '../server/generated/prisma/client'
import { DEMO_REFERENCE_SETTING_KEY } from '../shared/utils/demo'
import { LICENSE_CLOCK_SETTING_KEY } from '../shared/utils/license'
import { memoryDatabase } from './fixtures/sqlite'

/**
 * Commandes de secours de l'exploitant (.claude/architecture-sso.md § 8) sur une vraie base SQLite : ce qu'elles écrivent
 * est relu par les fonctions du serveur (liens de mot de passe, réglages du SSO).
 */

const prompts = vi.hoisted(() => ({ lines: [] as string[], confirm: vi.fn(async () => true), select: vi.fn(async () => 'later') }))
vi.mock('@clack/prompts', () => {
  const push = (text: string) => void prompts.lines.push(text)
  return { intro: push, outro: push, cancel: push, note: push, log: { info: push, warn: push, success: push }, confirm: prompts.confirm, select: prompts.select, isCancel: () => false }
})

const SITE = 'https://media.example.com'
const SSO = { enabled: true, name: 'Contoso', issuer: 'https://login.example.com/realms/contoso', clientId: 'surge', passwordLogin: 'emergency', secret: 'v1.a.b.c', testedAt: '2026-12-20T10:00:00.000Z' }
const TMP = mkdtempSync(join(tmpdir(), 'surge-media-operator-cli-'))
const ctx: CliContext = { t: createTranslator('fr'), packageDir: join(import.meta.dirname, '..'), instanceDir: TMP, isSource: true }

let prisma: PrismaClient
let tokens: typeof import('../server/utils/password-tokens')
let printed: string[]
let stdin: PassThrough

beforeAll(async () => {
  prisma = await memoryDatabase(`file:${join(TMP, 'test.db')}`) as unknown as PrismaClient
  vi.stubGlobal('usePrisma', async () => prisma)
  vi.stubGlobal('hashToken', (await import('../server/utils/auth')).hashToken)
  tokens = await import('../server/utils/password-tokens')
})
afterAll(async () => {
  await prisma.$disconnect()
  rmSync(TMP, { recursive: true, force: true })
})

beforeEach(async () => {
  stdin = new PassThrough()
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(stdin as unknown as typeof process.stdin)
  for (const name of ['DATABASE_PROVIDER', 'DATABASE_URL', 'DATABASE_URL_FILE', 'NUXT_SITE_URL']) vi.stubEnv(name, '')
  writeFileSync(join(TMP, '.env'), `DATABASE_PROVIDER="sqlite"\nDATABASE_URL="file:./test.db"\nNUXT_SITE_URL="${SITE}/"\n`)
  prompts.lines.length = 0
  prompts.confirm.mockClear().mockResolvedValue(true)
  printed = []
  vi.spyOn(console, 'log').mockImplementation((text: string) => void printed.push(text))
  vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit')
  })
  await prisma.auditEvent.deleteMany()
  await prisma.user.deleteMany()
  await prisma.setting.deleteMany()
})
afterEach(() => vi.restoreAllMocks())

const t = ctx.t
/** Script sans réponse : l'entrée se termine pendant que la question attend. */
const unanswered = () => {
  stdin.resume().end()
  return new Promise<never>(() => {})
}
const tokenOf = (link: string) => link.trim().split('/password/')[1]!

describe('surge-media user password-link', () => {
  it('crée un lien que le serveur accepte une seule fois, et annule le précédent', async () => {
    const user = await prisma.user.create({ data: { email: 'admin@example.com', role: 'ADMIN', passwordHash: 'hash' } })
    const previous = await tokens.issuePasswordLink(user, user.id)

    await runPasswordLink(ctx, { email: ' Admin@Example.com ' })
    expect(printed).toHaveLength(1)
    expect(printed[0]!.trim()).toMatch(/^https:\/\/media\.example\.com\/password\/[\w-]{43}$/)

    const record = await tokens.findValidPasswordToken(tokenOf(printed[0]!))
    expect(record).toMatchObject({ userId: user.id, purpose: 'RESET', createdById: null, usedAt: null })
    const hours = (record!.expiresAt.getTime() - record!.createdAt.getTime()) / 3_600_000
    expect(hours).toBeCloseTo(24)
    expect(await tokens.findValidPasswordToken(tokenOf(previous.path))).toBeNull()

    // Le lien ne figure pas au journal d'audit.
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'user.password_link' } })
    expect(audit).toMatchObject({ actorUserId: null, targetType: 'user', targetId: user.id, data: { label: 'admin@example.com', purpose: 'RESET', by: 'cli' } })
    expect(JSON.stringify(audit)).not.toContain(tokenOf(printed[0]!))
  })

  it('distingue l\'invitation jamais acceptée du compte relié au fournisseur, sans mot de passe', async () => {
    await prisma.user.create({ data: { email: 'invited@example.com' } })
    await prisma.user.create({ data: { email: 'linked@example.com', identities: { create: { identityKey: 'k', issuer: SSO.issuer, subject: 's' } } } })
    await runPasswordLink(ctx, { email: 'invited@example.com' })
    await runPasswordLink(ctx, { email: 'linked@example.com' })
    const [invited, linked] = await Promise.all(printed.map(link => tokens.findValidPasswordToken(tokenOf(link))))
    expect([invited!.purpose, linked!.purpose]).toEqual(['INVITATION', 'RESET'])
    expect(invited!.expiresAt.getTime() - invited!.createdAt.getTime()).toBe(7 * 24 * 3_600_000)
  })

  it('refuse une adresse absente, inconnue ou désactivée, sans rien écrire', async () => {
    await prisma.user.create({ data: { email: 'off@example.com', isActive: false, passwordHash: 'hash' } })
    for (const [email, message] of [
      [undefined, t('passwordLink.target')],
      ['nobody@example.com', t('passwordLink.unknown', { email: 'nobody@example.com' })],
      ['off@example.com', t('passwordLink.inactive', { email: 'off@example.com' })],
    ] as const) {
      await expect(runPasswordLink(ctx, { email })).rejects.toThrow('exit')
      expect(prompts.lines.at(-1)).toBe(message)
    }
    expect(printed).toEqual([])
    expect(await prisma.passwordToken.count()).toBe(0)
    expect(await prisma.auditEvent.count()).toBe(0)
  })

  it('prévient quand le mot de passe est réservé aux comptes de secours, ou qu\'un code reste demandé', async () => {
    await prisma.setting.create({ data: { key: 'sso', value: SSO } })
    await prisma.user.create({ data: { email: 'member@example.com', passwordHash: 'hash', mfaSecret: 'v1.x' } })
    await prisma.user.create({ data: { email: 'rescue@example.com', passwordHash: 'hash', emergencyLogin: true } })

    await runPasswordLink(ctx, { email: 'member@example.com' })
    expect(prompts.lines).toContain(t('passwordLink.restricted'))
    expect(prompts.lines).toContain(t('passwordLink.mfa', { email: 'member@example.com' }))

    prompts.lines.length = 0
    await runPasswordLink(ctx, { email: 'rescue@example.com' })
    expect(prompts.lines).not.toContain(t('passwordLink.restricted'))
    expect(prompts.lines).not.toContain(t('passwordLink.mfa', { email: 'rescue@example.com' }))
  })

  it('donne le chemin seul, avec une explication, sans NUXT_SITE_URL', async () => {
    writeFileSync(join(TMP, '.env'), 'DATABASE_URL="file:./test.db"\n')
    await prisma.user.create({ data: { email: 'admin@example.com', passwordHash: 'hash' } })
    await runPasswordLink(ctx, { email: 'admin@example.com' })
    expect(printed[0]!.trim()).toMatch(/^\/password\/[\w-]{43}$/)
    expect(prompts.lines).toContain(t('passwordLink.noSiteUrl'))
  })
})

describe('base de l\'installation', () => {
  it('lit DATABASE_URL_FILE et déduit le fournisseur de l\'URL, comme l\'image Docker', async () => {
    rmSync(join(TMP, '.env'))
    const secret = join(TMP, 'database-url')
    writeFileSync(secret, `file:${join(TMP, 'test.db')}\n`)
    vi.stubEnv('DATABASE_URL_FILE', secret)
    await runSsoDisable(ctx, {})
    expect(prompts.lines.at(-1)).toBe(t('ssoDisable.none'))

    // Rien n'écoute sur ce port : l'erreur vient du pilote PostgreSQL (ou de son absence), pas de SQLite.
    vi.stubEnv('DATABASE_URL', 'postgresql://surge:x@127.0.0.1:1/surge')
    await expect(runSsoDisable(ctx, {})).rejects.toThrow('exit')
    expect(prompts.lines.at(-1)).toMatch(/ECONNREFUSED|pg/)
  })
})

describe('surge-media sso disable', () => {
  it('arrête le SSO en gardant tous les autres réglages, et l\'inscrit au journal', async () => {
    await prisma.setting.create({ data: { key: 'sso', value: SSO } })
    await runSsoDisable(ctx, { yes: true })
    expect(prompts.confirm).not.toHaveBeenCalled()
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'sso' } })).value).toEqual({ ...SSO, enabled: false })
    const audit = await prisma.auditEvent.findFirstOrThrow()
    expect(audit).toMatchObject({ action: 'settings.updated', actorUserId: null, data: { section: 'sso', fields: ['enabled'], changes: { ssoEnabled: { from: true, to: false } }, by: 'cli' } })
    expect(prompts.lines).toContain(t('ssoDisable.done'))
  })

  it('ne change rien sans confirmation, sans réglages, ou si le SSO est déjà arrêté', async () => {
    await runSsoDisable(ctx, {})
    expect(prompts.lines.at(-1)).toBe(t('ssoDisable.none'))

    await prisma.setting.create({ data: { key: 'sso', value: SSO } })
    prompts.confirm.mockResolvedValue(false)
    await runSsoDisable(ctx, {})
    expect(prompts.lines.at(-1)).toBe(t('cancelled'))
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'sso' } })).value).toEqual(SSO)

    await prisma.setting.update({ where: { key: 'sso' }, data: { value: { ...SSO, enabled: false } } })
    await runSsoDisable(ctx, {})
    expect(prompts.lines.at(-1)).toBe(t('ssoDisable.already'))
    expect(await prisma.auditEvent.count()).toBe(0)
  })

  it('garde un réglage changé pendant la confirmation', async () => {
    await prisma.setting.create({ data: { key: 'sso', value: SSO } })
    prompts.confirm.mockImplementation(async () => {
      await prisma.setting.update({ where: { key: 'sso' }, data: { value: { ...SSO, name: 'Nouveau nom' } } })
      return true
    })
    await runSsoDisable(ctx, {})
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'sso' } })).value).toEqual({ ...SSO, name: 'Nouveau nom', enabled: false })
  })
})

describe('question sans réponse (script, tâche planifiée)', () => {
  const database = { provider: 'sqlite', url: 'file:./test.db' }
  const archive = join(TMP, 'demo.tar.gz')

  it.each<[string, () => Promise<void>]>([
    ['init', () => runInit(ctx, { ...database, siteUrl: 'https://autre.example.com' })],
    ['db reset', () => runReset(ctx, database)],
    ['user mfa-reset', () => runMfaReset(ctx, { email: 'admin@example.com' })],
    ['sso disable', () => runSsoDisable(ctx, {})],
    ['license clock-reset', () => runLicenseClockReset(ctx, {})],
    ['stats purge', () => runStatsPurge(ctx, { all: true })],
    ['demo snapshot', () => runDemoSnapshot(ctx, { out: archive })],
    ['demo restore', () => runDemoRestore(ctx, { from: archive })],
  ])('%s échoue sans rien changer, au lieu de sembler réussir', async (_, run) => {
    const env = join(TMP, '.env')
    writeFileSync(env, `${readFileSync(env, 'utf8')}NUXT_DEMO_MODE="true"\n`)
    writeFileSync(archive, 'déjà là')
    await prisma.user.create({ data: { email: 'admin@example.com', role: 'ADMIN', mfaSecret: 'v1.a.b.c', mfaEnabledAt: new Date() } })
    await prisma.setting.createMany({ data: [
      { key: 'sso', value: SSO },
      { key: LICENSE_CLOCK_SETTING_KEY, value: Date.now() + 86_400_000 },
      { key: DEMO_REFERENCE_SETTING_KEY, value: Date.now() },
    ] })
    const state = async () => ({ users: await prisma.user.findMany(), settings: await prisma.setting.findMany({ orderBy: { key: 'asc' } }), audit: await prisma.auditEvent.count(), env: readFileSync(env, 'utf8'), archive: readFileSync(archive, 'utf8') })
    const before = await state()

    prompts.confirm.mockImplementation(unanswered)
    await expect(run()).rejects.toThrow('exit')
    expect(process.exit).toHaveBeenCalledWith(1)
    expect(prompts.confirm).toHaveBeenCalledOnce()
    expect(prompts.lines.at(-1)).toBe(t('needsYes'))
    expect(await state()).toEqual(before)
  })

  it('usage non déclaré à la fin de init : comme « Plus tard », la base est déjà prête', async () => {
    prompts.select.mockImplementation(unanswered)
    await initUsageStep(ctx, {})
    expect(prompts.lines.at(-1)).toBe(t('usage.later'))
    expect(process.exit).not.toHaveBeenCalled()
    expect(await prisma.setting.count()).toBe(0)
  })

  it('accepte la réponse envoyée par un script, même si l\'entrée se termine juste après', async () => {
    const answer = new Promise<boolean>(resolve => stdin.once('data', () => resolve(true)))
    stdin.end('y\n')
    expect(await answerTo(answer)).toBe(true)
    expect(stdin.listenerCount('end')).toBe(0)
  })

  it('entrée déjà terminée par une question précédente : pas d\'attente', async () => {
    stdin.resume().end()
    await new Promise(resolve => stdin.once('end', resolve))
    expect(await answerTo(new Promise(() => {}))).toBe(NO_ANSWER)
  })
})
