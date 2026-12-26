import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliContext } from '../cli/database'
import { createTranslator } from '../cli/i18n'
import { runSsoDisable } from '../cli/sso'
import { runPasswordLink } from '../cli/user'
import type { PrismaClient } from '../server/generated/prisma/client'
import { memoryDatabase } from './fixtures/sqlite'

/**
 * Commandes de secours de l'exploitant (.claude/architecture-sso.md § 8) sur une vraie base SQLite : ce qu'elles écrivent
 * est relu par les fonctions du serveur (liens de mot de passe, réglages du SSO).
 */

const prompts = vi.hoisted(() => ({ lines: [] as string[], confirm: vi.fn(async () => true) }))
vi.mock('@clack/prompts', () => {
  const push = (text: string) => void prompts.lines.push(text)
  return { intro: push, outro: push, cancel: push, log: { info: push, warn: push, success: push }, confirm: prompts.confirm, isCancel: () => false }
})

const SITE = 'https://media.example.com'
const SSO = { enabled: true, name: 'Contoso', issuer: 'https://login.example.com/realms/contoso', clientId: 'surge', passwordLogin: 'emergency', secret: 'v1.a.b.c', testedAt: '2026-12-20T10:00:00.000Z' }
const TMP = mkdtempSync(join(tmpdir(), 'surge-media-operator-cli-'))
const ctx: CliContext = { t: createTranslator('fr'), packageDir: join(import.meta.dirname, '..'), instanceDir: TMP, isSource: true }

let prisma: PrismaClient
let tokens: typeof import('../server/utils/password-tokens')
let printed: string[]
const { isTTY } = process.stdin

beforeAll(async () => {
  prisma = await memoryDatabase(`file:${join(TMP, 'test.db')}`) as unknown as PrismaClient
  vi.stubGlobal('usePrisma', async () => prisma)
  vi.stubGlobal('hashToken', (await import('../server/utils/auth')).hashToken)
  tokens = await import('../server/utils/password-tokens')
})
afterAll(async () => {
  process.stdin.isTTY = isTTY
  await prisma.$disconnect()
  rmSync(TMP, { recursive: true, force: true })
})

beforeEach(async () => {
  process.stdin.isTTY = true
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

  it('échoue sans terminal ni --yes, au lieu de sembler réussir', async () => {
    await prisma.setting.create({ data: { key: 'sso', value: SSO } })
    process.stdin.isTTY = false
    await expect(runSsoDisable(ctx, {})).rejects.toThrow('exit')
    expect(prompts.lines.at(-1)).toBe(t('ssoDisable.needsYes'))
    expect(prompts.confirm).not.toHaveBeenCalled()
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'sso' } })).value).toEqual(SSO)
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
