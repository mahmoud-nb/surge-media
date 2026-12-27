import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import type { User as SessionUser, UserSession } from '#auth-utils'
import { PASSWORD_MIN_LENGTH } from '#shared/schemas/auth'
import { hasPermission, type Permission, type Role } from '#shared/utils/permissions'
import type { Role as PrismaRole, User } from '../generated/prisma/client'
import { log } from '../lib/log'

// Échoue à la compilation si ROLES (shared/utils/permissions.ts) et l'enum Prisma divergent.
type SameRoles = [Role, PrismaRole] extends [PrismaRole, Role] ? true : never
const rolesInSync: SameRoles = true
void rolesInSync

/** Durée de session par défaut (secondes) si NUXT_SESSION_MAX_AGE n'est pas défini. */
const DEFAULT_SESSION_MAX_AGE = 60 * 60 * 12
/** Mise à jour de Session.lastSeenAt au plus toutes les 5 minutes (évite une écriture par requête). */
const LAST_SEEN_INTERVAL_MS = 5 * 60_000

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Comparaison en temps constant de deux chaînes de longueurs quelconques. */
function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

export function toSessionUser(user: User): SessionUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, locale: user.locale }
}

/** Preuve qui ouvre la session, quand ce n'est pas le mot de passe : identité du fournisseur et date de sa saisie. */
export interface SessionIdentity {
  identityId: string
  /** Date de saisie chez le fournisseur ; null s'il ne la donne pas : les actions sensibles demanderont une confirmation. */
  verifiedAt: Date | null
}

/** Date de saisie annoncée par le fournisseur, au plus maintenant ; une date passée si elle manque ou n'est pas crédible. */
function providerVerifiedAt(verifiedAt: Date | null, now: Date): Date {
  if (!verifiedAt || verifiedAt.getTime() > now.getTime() + SSO_CLOCK_SKEW_SECONDS * 1000) return new Date(0)
  return verifiedAt < now ? verifiedAt : now
}

/**
 * Ouvre une session d'administration : enregistrement en base (révocable) et cookie
 * scellé HTTP-only. `replaceUserSession` régénère le cookie (anti-fixation de session).
 * Après un mot de passe : `startPasswordSession` ; après le SSO : avec `identity`.
 */
export async function startSession(event: H3Event, user: User, identity?: SessionIdentity): Promise<void> {
  const prisma = await usePrisma()
  const token = randomBytes(32).toString('base64url')
  const maxAge = useRuntimeConfig(event).session.maxAge ?? DEFAULT_SESSION_MAX_AGE
  const now = new Date()

  await prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: now } } })
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + maxAge * 1000),
      ipAddress: getRequestIP(event)?.slice(0, 191),
      userAgent: getRequestHeader(event, 'user-agent')?.slice(0, 191),
      // Une connexion SSO peut être silencieuse : elle ne vaut jamais saisie « maintenant » (défaut de la colonne).
      ...(identity ? { identityId: identity.identityId, passwordVerifiedAt: providerVerifiedAt(identity.verifiedAt, now) } : {}),
    },
  })
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } })
  await replaceUserSession(event, { user: toSessionUser(user), secure: { token }, loggedInAt: now.getTime() })
}

/** Session ouverte par un mot de passe (et son second facteur) ; signale celle d'un compte de secours. */
export async function startPasswordSession(event: H3Event, user: User): Promise<void> {
  await startSession(event, user)
  await reportEmergencyLogin(event, user)
}

/** Valide la session en base et renvoie l'utilisateur à jour, ou null (expirée, révoquée, compte désactivé). */
export async function resolveSession(session: Partial<UserSession>): Promise<User | null> {
  const token = session.secure?.token
  if (!token) return null

  const prisma = await usePrisma()
  const record = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  })
  if (!record || record.expiresAt <= new Date() || !record.user.isActive) return null

  if (Date.now() - record.lastSeenAt.getTime() > LAST_SEEN_INTERVAL_MS) {
    await prisma.session.update({ where: { id: record.id }, data: { lastSeenAt: new Date() } })
  }
  return record.user
}

/** Session ouverte par le fournisseur d'identité ? Il garde alors la sienne après une déconnexion de SurgeMedia. */
export async function isProviderSession(session: Partial<UserSession>): Promise<boolean> {
  const token = session.secure?.token
  if (!token) return false
  const prisma = await usePrisma()
  return await prisma.session.count({ where: { tokenHash: hashToken(token), identityId: { not: null } } }) > 0
}

/** Supprime la session en base (déconnexion, révocation). */
export async function revokeSession(session: Partial<UserSession>): Promise<void> {
  const token = session.secure?.token
  if (!token) return
  const prisma = await usePrisma()
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } })
}

/**
 * Protège une route API de l'administration : session valide en base, compte actif
 * et, si demandé, permission du rôle. Lève 401 ou 403.
 */
export async function requireAuth(event: H3Event, permission?: Permission): Promise<User> {
  let user = event.context.authUser as User | undefined
  if (!user) {
    const resolved = await resolveSession(await getUserSession(event))
    if (!resolved) {
      await clearUserSession(event)
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
    user = event.context.authUser = resolved
  }
  if (permission && !hasPermission(user.role, permission)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }
  return user
}

/** Erreur de confirmation du mot de passe : statut HTTP + code (`data.code`) traduit par l'interface. */
export function authError(statusCode: 403 | 422, code: AuthErrorCode) {
  return createError({ statusCode, statusMessage: code, data: { code } })
}

/** Enregistrement en base de la session courante (celle du cookie), ou null. */
async function currentSessionRecord(event: H3Event) {
  const { secure } = await getUserSession(event)
  if (!secure?.token) return null
  const prisma = await usePrisma()
  return prisma.session.findUnique({ where: { tokenHash: hashToken(secure.token) }, select: { id: true, passwordVerifiedAt: true } })
}

/**
 * Action sensible (« mode sudo ») : session valide ET mot de passe saisi il y a moins de
 * REAUTH_WINDOW_SECONDS (connexion ou confirmation) — ou appareil de confiance de ce compte
 * (server/utils/trusted-devices.ts) —, sinon 403 REAUTH_REQUIRED.
 * À appeler avant tout effet de bord ; l'interface rejoue l'action après confirmation.
 */
export async function requireRecentPassword(event: H3Event): Promise<User> {
  const user = await requireAuth(event)
  if (await recentlyConfirmed(event, user)) return user
  throw authError(403, 'REAUTH_REQUIRED')
}

/** Une action sensible serait-elle acceptée maintenant, sans nouvelle confirmation ? */
export async function recentlyConfirmed(event: H3Event, user: User): Promise<boolean> {
  const session = await currentSessionRecord(event)
  if (!session) return false
  return isRecentlyVerified(session.passwordVerifiedAt) || await findTrustedDevice(event, user) !== null
}

/** Note une saisie réussie du mot de passe pour la session courante ; renvoie sa date. */
export async function markPasswordVerified(event: H3Event): Promise<Date> {
  const session = await currentSessionRecord(event)
  if (!session) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const prisma = await usePrisma()
  const verifiedAt = new Date()
  await prisma.session.update({ where: { id: session.id }, data: { passwordVerifiedAt: verifiedAt } })
  return verifiedAt
}

/**
 * Compte d'amorçage (première connexion) : NUXT_BOOTSTRAP_ADMIN_EMAIL et
 * NUXT_BOOTSTRAP_ADMIN_PASSWORD. Il n'est utilisable que tant qu'aucun utilisateur
 * n'existe : la première connexion crée l'administrateur en base, puis ces
 * variables sont ignorées et doivent être supprimées.
 */
export async function authenticateBootstrapAdmin(event: H3Event, email: string, password: string): Promise<User | null> {
  const config = useRuntimeConfig(event).bootstrapAdmin
  const bootstrapEmail = config.email.trim().toLowerCase()
  if (!bootstrapEmail || !config.password || bootstrapEmail !== email) return null
  if (config.password.length < PASSWORD_MIN_LENGTH) {
    log.warn('account.bootstrap.refused', { min: PASSWORD_MIN_LENGTH })
    return null
  }
  if (!safeEqual(password, config.password)) return null

  const prisma = await usePrisma()
  if (await prisma.user.count() > 0) return null

  try {
    return await prisma.user.create({
      data: { email, role: 'ADMIN', passwordHash: await hashUserPassword(password) },
    })
  }
  catch {
    // Deux premières connexions simultanées : l'autre requête a créé le compte.
    return prisma.user.findUnique({ where: { email } })
  }
}
