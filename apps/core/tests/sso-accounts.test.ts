import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as permissions from '#shared/utils/permissions'
import type { PrismaClient, User } from '../server/generated/prisma/client'
import { applySsoAccountPlan, identityKey, planSsoAccount, type SsoAccountPlan, type SsoAccountSettings } from '../server/lib/sso/accounts'
import type { SsoProfile } from '../server/lib/sso/claims'
import { memoryDatabase } from './fixtures/sqlite'

/** Choix et création du compte d'une identité (.claude/architecture-sso.md § 6), sur une vraie base SQLite. */

let prisma: PrismaClient
beforeAll(async () => {
  // Importés d'office par Nuxt (bornes des rôles de projet).
  for (const [name, value] of Object.entries(permissions)) vi.stubGlobal(name, value)
  prisma = await memoryDatabase() as unknown as PrismaClient
})
afterAll(() => prisma.$disconnect())
beforeEach(() => prisma.user.deleteMany())

const ISSUER = 'https://idp.example.com'
const settings: SsoAccountSettings = { domains: ['example.com'], autoCreate: false, groupsClaim: '', createGroups: [], roleMode: 'manual', roleMapping: [], passwordLogin: 'all' }
const profile = (change: Partial<SsoProfile> = {}): SsoProfile => ({ issuer: ISSUER, subject: 's-1', email: 'jane@example.com', emailTrusted: true, name: 'Jane', locale: 'en', hostedDomain: null, groups: null, groupsOverage: false, authTime: null, ...change })
const byGroup: Partial<SsoAccountSettings> = { groupsClaim: 'groups', roleMode: 'claim', roleMapping: [{ value: 'admins', role: 'ADMIN' }, { value: 'editors', role: 'EDITOR' }] }

const createUser = (data: Partial<User> = {}) => prisma.user.create({ data: { email: 'jane@example.com', role: 'EDITOR', passwordHash: 'hash', ...data } })
const plan = (change: Partial<SsoAccountSettings> = {}, who: Partial<SsoProfile> = {}) => planSsoAccount(prisma, { ...settings, ...change }, profile(who))
const refusal = (result: SsoAccountPlan) => result.action === 'refuse' ? `${result.code}/${result.reason}` : result.action

async function signIn(change: Partial<SsoAccountSettings> = {}, who: Partial<SsoProfile> = {}) {
  const result = await plan(change, who)
  if (result.action === 'refuse') throw new Error(refusal(result))
  return applySsoAccountPlan(prisma, result, profile(who))
}

describe('compte existant, relié par son adresse', () => {
  it('relié une fois, retrouvé ensuite par son identifiant même si l\'adresse change', async () => {
    const user = await createUser()
    await expect(signIn()).resolves.toMatchObject({ user: { id: user.id, name: 'Jane' }, linked: true, created: false })
    const again = await signIn({}, { email: 'jane.new@example.com' })
    expect(again).toMatchObject({ user: { id: user.id, email: 'jane@example.com' }, linked: false })
    await expect(prisma.userIdentity.findMany()).resolves.toMatchObject([{ userId: user.id, email: 'jane.new@example.com' }])
  })

  it('jamais relié sans adresse certifiée, domaine autorisé, ni pour un administrateur', async () => {
    const user = await createUser()
    expect(refusal(await plan({}, { emailTrusted: false }))).toBe('link_required/email_unverified')
    expect(refusal(await plan({ domains: [] }))).toBe('link_required/domain')
    expect(refusal(await plan({}, { email: null, emailTrusted: false }))).toBe('email_unverified/email_missing')
    await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } })
    expect(refusal(await plan())).toBe('link_required/admin_account')
    // Même quand le fournisseur donne le rôle.
    expect(refusal(await plan(byGroup, { groups: ['admins'] }))).toBe('link_required/admin_account')
    await expect(prisma.userIdentity.count()).resolves.toBe(0)
  })

  it('adresse réattribuée à une autre personne : refusée', async () => {
    await createUser()
    await signIn()
    expect(refusal(await plan({}, { subject: 's-2' }))).toBe('link_required/other_identity')
  })

  it('compte désactivé, relié ou non ; état tu si l\'adresse n\'est pas certifiée', async () => {
    const user = await createUser({ isActive: false })
    expect(refusal(await plan())).toBe('account_inactive/account_inactive')
    expect(refusal(await plan({}, { emailTrusted: false }))).toBe('link_required/email_unverified')
    await prisma.userIdentity.create({ data: { userId: user.id, identityKey: identityKey(ISSUER, 's-1'), issuer: ISSUER, subject: 's-1' } })
    expect(refusal(await plan())).toBe('account_inactive/account_inactive')
  })

  it('invitation acceptée par le fournisseur : son lien de mot de passe est annulé', async () => {
    const user = await createUser({ passwordHash: null })
    await prisma.passwordToken.create({ data: { userId: user.id, tokenHash: 't', purpose: 'INVITATION', expiresAt: new Date(Date.now() + 60_000) } })
    await signIn()
    await expect(prisma.passwordToken.count()).resolves.toBe(0)
  })

  it('même identifiant chez un autre fournisseur : autre personne', async () => {
    await createUser()
    await signIn()
    expect(identityKey('https://a', 'b')).not.toBe(identityKey('https://a\0b', ''))
    expect(refusal(await plan({}, { issuer: 'https://other.example', email: 'x@example.com' }))).toBe('no_account/no_account')
  })
})

describe('création automatique', () => {
  it('arrêtée par défaut ; sinon domaine autorisé et adresse certifiée exigés', async () => {
    expect(refusal(await plan())).toBe('no_account/no_account')
    expect(refusal(await plan({ autoCreate: true }, { emailTrusted: false }))).toBe('email_unverified/email_unverified')
    expect(refusal(await plan({ autoCreate: true }, { email: 'jane@evil.example' }))).toBe('domain_refused/domain')
    await expect(signIn({ autoCreate: true })).resolves.toMatchObject({ created: true, user: { email: 'jane@example.com', name: 'Jane', role: 'EDITOR', locale: 'en', passwordHash: null } })
  })

  it('condition de groupe', async () => {
    const create = { autoCreate: true, groupsClaim: 'groups', createGroups: ['media'] }
    expect(refusal(await plan(create, { groups: ['other'] }))).toBe('no_role/create_group')
    expect(refusal(await plan(create))).toBe('no_role/groups_missing')
    expect(refusal(await plan(create, { groupsOverage: true }))).toBe('no_role/groups_overage')
    expect(refusal(await plan(create, { groups: ['media'] }))).toBe('create')
  })

  it('deux premières connexions simultanées : un seul compte', async () => {
    const first = await plan({ autoCreate: true })
    const second = await plan({ autoCreate: true })
    if (first.action === 'refuse' || second.action === 'refuse') throw new Error('refusé')
    await applySsoAccountPlan(prisma, first, profile())
    await expect(applySsoAccountPlan(prisma, second, profile())).rejects.toMatchObject({ code: 'P2002' })
    expect(refusal(await plan({ autoCreate: true }))).toBe('sign-in')
    await expect(prisma.user.count()).resolves.toBe(1)
  })
})

it('compte créé par une connexion simultanée entre les deux lectures : connexion, pas refus', async () => {
  await signIn({ autoCreate: true })
  const findUnique = vi.fn().mockResolvedValueOnce(null).mockImplementation(args => prisma.userIdentity.findUnique(args))
  const db = { userIdentity: { findUnique }, user: prisma.user } as unknown as PrismaClient
  await expect(planSsoAccount(db, { ...settings, autoCreate: true }, profile())).resolves.toMatchObject({ action: 'sign-in' })
  expect(findUnique).toHaveBeenCalledTimes(2)
})

describe('rôle donné par le fournisseur', () => {
  it('relu à chaque connexion, dans les deux sens', async () => {
    await createUser({ email: 'root@example.com', role: 'ADMIN' })
    await createUser()
    await expect(signIn(byGroup, { groups: ['editors', 'admins'] })).resolves.toMatchObject({ user: { role: 'ADMIN' }, previousRole: 'EDITOR' })
    await expect(signIn(byGroup, { groups: ['admins'] })).resolves.toMatchObject({ previousRole: null })
    await expect(signIn(byGroup, { groups: ['editors'] })).resolves.toMatchObject({ user: { role: 'EDITOR' }, previousRole: 'ADMIN' })
  })

  it('groupe absent, liste incomplète ou sans correspondance : refus', async () => {
    await createUser()
    await signIn()
    expect(refusal(await plan(byGroup, { groups: [] }))).toBe('no_role/role_unmatched')
    expect(refusal(await plan(byGroup))).toBe('no_role/groups_missing')
    expect(refusal(await plan(byGroup, { groupsOverage: true }))).toBe('no_role/groups_overage')
  })

  it('dernier administrateur et dernier compte de secours jamais rétrogradés', async () => {
    const user = await createUser()
    await signIn()
    await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN', emergencyLogin: true } })
    await expect(plan(byGroup, { groups: ['editors'] })).resolves.toMatchObject({ role: 'ADMIN', roleKept: true })
    await createUser({ email: 'root@example.com', role: 'ADMIN' })
    await expect(plan({ ...byGroup, passwordLogin: 'emergency' }, { groups: ['editors'] })).resolves.toMatchObject({ role: 'ADMIN', roleKept: true })
    await expect(plan(byGroup, { groups: ['editors'] })).resolves.toMatchObject({ role: 'EDITOR', roleKept: false })
  })
})

describe('Google', () => {
  it('organisation vérifiée à chaque connexion, même pour un compte relié', async () => {
    const google = { issuer: 'https://accounts.google.com' }
    await createUser()
    expect(refusal(await plan({}, google))).toBe('domain_refused/hosted_domain')
    await signIn({}, { ...google, hostedDomain: 'example.com' })
    expect(refusal(await plan({}, google))).toBe('domain_refused/hosted_domain')
    expect(refusal(await plan({}, { ...google, hostedDomain: 'example.com' }))).toBe('sign-in')
  })
})

it('supprimer un compte supprime ses identités ; supprimer une identité garde la session', async () => {
  const user = await createUser()
  const { identityId } = await signIn()
  await prisma.session.create({ data: { userId: user.id, identityId, tokenHash: 'x', expiresAt: new Date(Date.now() + 60_000) } })
  await prisma.userIdentity.delete({ where: { id: identityId } })
  await expect(prisma.session.findMany()).resolves.toMatchObject([{ identityId: null }])
  await signIn()
  await prisma.user.delete({ where: { id: user.id } })
  await expect(prisma.userIdentity.count()).resolves.toBe(0)
})
