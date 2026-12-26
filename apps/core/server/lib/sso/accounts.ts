import { createHash } from 'node:crypto'
import type { SsoSettings } from '#shared/schemas/sso'
import type { Role } from '#shared/utils/permissions'
import { isGoogleIssuer, type SsoResultCode } from '#shared/utils/sso'
import type { Prisma, PrismaClient, User, UserIdentity } from '../../generated/prisma/client'
import { membershipNormalization } from '../projects/service'
import { mappedRole, profileDomainAllowed, type SsoProfile } from './claims'

/**
 * Compte d'une identité du fournisseur (.claude/architecture-sso.md § 6) : d'abord un **plan** (lecture seule, montré tel
 * quel par l'essai des réglages), puis son application. Le compte se retrouve par l'émetteur et l'identifiant (`iss` et
 * `sub`), jamais par l'adresse : celle-ci ne sert qu'une fois, pour relier un compte existant, sous conditions.
 */

type Database = PrismaClient | Prisma.TransactionClient

/** Empreinte unique d'une identité. Séparateur \0 : aucune confusion possible entre émetteur et identifiant. */
export function identityKey(issuer: string, subject: string): string {
  return createHash('sha256').update(`${issuer}\0${subject}`).digest('hex')
}

/** Raison précise d'un refus : journal du serveur et essai, jamais la page de connexion. */
export type SsoRefusalReason
  = | 'hosted_domain' | 'domain' | 'email_missing' | 'email_unverified' | 'account_inactive' | 'admin_account' | 'other_identity'
    | 'no_account' | 'create_group' | 'groups_missing' | 'groups_overage' | 'role_unmatched'

export type SsoAccountPlan
  = | { action: 'refuse', code: SsoResultCode, reason: SsoRefusalReason, userId?: string }
  /** `roleKept` : rôle du fournisseur non appliqué, il retirerait le dernier administrateur ou compte de secours. */
    | { action: 'sign-in', user: User, identity: UserIdentity, role: Role, roleKept: boolean }
    | { action: 'link', user: User, role: Role, roleKept: boolean }
    | { action: 'create', email: string, role: Role }

export type SsoAccountSettings = Pick<SsoSettings, 'domains' | 'autoCreate' | 'groupsClaim' | 'createGroups' | 'roleMode' | 'roleMapping' | 'passwordLogin'>

/** Comptes de secours utilisables : ceux par lesquels un administrateur peut toujours entrer avec un mot de passe. */
export const EMERGENCY_ACCOUNT_WHERE = { role: 'ADMIN', isActive: true, emergencyLogin: true, passwordHash: { not: null } } as const satisfies Prisma.UserWhereInput

/** Ce changement retirerait-il le dernier administrateur actif, ou le dernier compte de secours quand il en faut un ? */
export async function lastAccess(db: Database, user: User, restricted: boolean): Promise<'admin' | 'emergency' | null> {
  if (user.role !== 'ADMIN' || !user.isActive) return null
  if (await db.user.count({ where: { role: 'ADMIN', isActive: true, id: { not: user.id } } }) === 0) return 'admin'
  if (!restricted || !user.emergencyLogin || !user.passwordHash) return null
  return await db.user.count({ where: { ...EMERGENCY_ACCOUNT_WHERE, id: { not: user.id } } }) === 0 ? 'emergency' : null
}

/** Rôle voulu par le fournisseur, ou le refus si aucun groupe ne correspond ; null quand le rôle se règle à la main. */
function providerRole(settings: SsoAccountSettings, profile: SsoProfile): { role: Role | null } | { reason: SsoRefusalReason } {
  if (settings.roleMode !== 'claim') return { role: null }
  if (profile.groupsOverage) return { reason: 'groups_overage' }
  if (!profile.groups) return { reason: 'groups_missing' }
  const role = mappedRole(profile.groups, settings.roleMapping)
  return role ? { role } : { reason: 'role_unmatched' }
}

/** Rôle à donner à un compte existant : jamais de rétrogradation qui fermerait l'administration à tout le monde. */
async function nextRole(db: Database, user: User, wanted: Role | null, restricted: boolean): Promise<{ role: Role, roleKept: boolean }> {
  if (!wanted || wanted === user.role) return { role: user.role, roleKept: false }
  if (wanted !== 'ADMIN' && await lastAccess(db, user, restricted)) return { role: user.role, roleKept: true }
  return { role: wanted, roleKept: false }
}

/** Que faire de cette identité ? Lecture seule. */
export async function planSsoAccount(db: Database, settings: SsoAccountSettings, profile: SsoProfile): Promise<SsoAccountPlan> {
  const refuse = (code: SsoResultCode, reason: SsoRefusalReason, userId?: string): SsoAccountPlan => ({ action: 'refuse', code, reason, ...(userId ? { userId } : {}) })
  const restricted = settings.passwordLogin === 'emergency'

  // Google : l'organisation est vérifiée à chaque connexion, même pour une identité déjà reliée (SO9).
  if (isGoogleIssuer(profile.issuer) && !profileDomainAllowed(profile, settings.domains)) return refuse('domain_refused', 'hosted_domain')

  const wanted = providerRole(settings, profile)
  const key = identityKey(profile.issuer, profile.subject)
  const identity = await db.userIdentity.findUnique({ where: { identityKey: key }, include: { user: true } })
  if (identity) {
    const { user, ...record } = identity
    if (!user.isActive) return refuse('account_inactive', 'account_inactive', user.id)
    if ('reason' in wanted) return refuse('no_role', wanted.reason, user.id)
    return { action: 'sign-in', user, identity: record, ...await nextRole(db, user, wanted.role, restricted) }
  }

  if (!profile.email) return refuse('email_unverified', 'email_missing')
  const existing = await db.user.findUnique({ where: { email: profile.email }, include: { identities: { where: { issuer: profile.issuer.slice(0, 191) }, select: { identityKey: true } } } })
  if (existing) {
    const { identities, ...user } = existing
    // Relié entre les deux lectures, par une connexion simultanée de la même personne : l'identité existe maintenant.
    if (identities.some(linked => linked.identityKey === key)) return planSsoAccount(db, settings, profile)
    // Rien n'est dit de l'état du compte tant que l'adresse n'est pas sûre.
    if (!profile.emailTrusted) return refuse('link_required', 'email_unverified', user.id)
    if (!profileDomainAllowed(profile, settings.domains)) return refuse('link_required', 'domain', user.id)
    if (!user.isActive) return refuse('account_inactive', 'account_inactive', user.id)
    // Compte qu'un attaquant viserait en modifiant une adresse dans l'annuaire : son titulaire le relie lui-même.
    if (user.role === 'ADMIN') return refuse('link_required', 'admin_account', user.id)
    // Même adresse, autre personne (adresse réattribuée) ou identité recréée : un administrateur délie d'abord l'ancienne.
    if (identities.length) return refuse('link_required', 'other_identity', user.id)
    if ('reason' in wanted) return refuse('no_role', wanted.reason, user.id)
    return { action: 'link', user, ...await nextRole(db, user, wanted.role, restricted) }
  }

  if (!settings.autoCreate) return refuse('no_account', 'no_account')
  if (!profile.emailTrusted) return refuse('email_unverified', 'email_unverified')
  if (settings.domains.length && !profileDomainAllowed(profile, settings.domains)) return refuse('domain_refused', 'domain')
  if (settings.createGroups.length) {
    if (profile.groupsOverage) return refuse('no_role', 'groups_overage')
    if (!profile.groups) return refuse('no_role', 'groups_missing')
    if (!profile.groups.some(group => settings.createGroups.includes(group))) return refuse('no_role', 'create_group')
  }
  if ('reason' in wanted) return refuse('no_role', wanted.reason)
  return { action: 'create', email: profile.email, role: wanted.role ?? 'EDITOR' }
}

export interface SsoAccountResult {
  user: User
  identityId: string
  /** Pour le journal d'audit. */
  created: boolean
  linked: boolean
  previousRole: Role | null
}

/** Colonnes d'une identité ; émetteur et identifiant y sont tronqués (VARCHAR(191) sous MySQL), l'empreinte fait foi. */
function identityData(profile: SsoProfile, now: Date) {
  return {
    identityKey: identityKey(profile.issuer, profile.subject),
    issuer: profile.issuer.slice(0, 191),
    subject: profile.subject.slice(0, 191),
    email: profile.email,
    lastLoginAt: now,
  }
}

/**
 * Relie une identité à un compte. Les liens de mot de passe en attente sont annulés : une invitation vient d'être
 * acceptée par le fournisseur, son lien ne doit plus permettre à un tiers de choisir un mot de passe.
 */
export async function linkIdentity(db: Database, userId: string, profile: SsoProfile): Promise<UserIdentity> {
  const identity = await db.userIdentity.create({ data: { ...identityData(profile, new Date()), userId } })
  await db.passwordToken.deleteMany({ where: { userId, usedAt: null } })
  return identity
}

/** Applique un plan accepté. Contrainte d'unicité violée (deux premières connexions simultanées) : l'erreur remonte. */
export async function applySsoAccountPlan(prisma: PrismaClient, plan: Exclude<SsoAccountPlan, { action: 'refuse' }>, profile: SsoProfile): Promise<SsoAccountResult> {
  if (plan.action === 'create') {
    const user = await prisma.user.create({
      data: {
        email: plan.email,
        name: profile.name,
        role: plan.role,
        ...(profile.locale ? { locale: profile.locale } : {}),
        identities: { create: identityData(profile, new Date()) },
      },
      include: { identities: { select: { id: true } } },
    })
    const { identities, ...created } = user
    return { user: created, identityId: identities[0]!.id, created: true, linked: true, previousRole: null }
  }

  const previousRole = plan.role === plan.user.role ? null : plan.user.role
  return prisma.$transaction(async (tx) => {
    const identityId = plan.action === 'link'
      ? (await linkIdentity(tx, plan.user.id, profile)).id
      : (await tx.userIdentity.update({ where: { id: plan.identity.id }, data: { email: profile.email, lastLoginAt: new Date() } })).id
    let user = plan.user
    if (previousRole) {
      user = await tx.user.update({ where: { id: user.id }, data: { role: plan.role } })
      for (const operation of membershipNormalization(tx as PrismaClient, user.id, plan.role)) await operation
    }
    // Compte invité sans nom : celui du fournisseur, jamais imposé ensuite.
    if (!user.name && profile.name) user = await tx.user.update({ where: { id: user.id }, data: { name: profile.name } })
    return { user, identityId, created: false, linked: plan.action === 'link', previousRole }
  })
}
