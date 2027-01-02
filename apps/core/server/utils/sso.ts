import type { H3Event } from 'h3'
import type { SsoSettings, StoredSso } from '#shared/schemas/sso'
import { emailDomainAllowed, isGoogleIssuer, isLoopbackUrl, SSO_CLOCK_SKEW_SECONDS, SSO_FLOW_SECONDS, type SsoErrorCode, type SsoPurpose, type SsoResultCode, type SsoUnavailableReason } from '#shared/utils/sso'
import { EMAIL_LOCALES, type EmailLocale } from '#shared/utils/users'
import type { Prisma, User, UserIdentity } from '../generated/prisma/client'
import { invalidateUserCredentials } from '../lib/access/credentials'
import { log, withoutStack } from '../lib/log'
import { emergencyLoginMail } from '../lib/mail/emergency-login'
import { mailEnabled, sendMail } from '../lib/mail/transport'
import { applySsoAccountPlan, EMERGENCY_ACCOUNT_WHERE, identityKey, linkIdentity, planSsoAccount } from '../lib/sso/accounts'
import { type SsoClaims, type SsoProfile, ssoProfile } from '../lib/sso/claims'
import { buildSsoAuthorization, exchangeSsoCode, SsoProviderError, useSsoClient } from '../lib/sso/provider'
import { connectionChanged, failedTest, openSsoSecret, readSsoTest, readStoredSso, successfulTest, writeSsoTest, writeStoredSso } from '../lib/sso/settings'
import type { SealedCookie } from './sealed-cookie'

/**
 * Connexion par le fournisseur d'identité (SSO, OpenID Connect) — architecture : .claude/architecture-sso.md.
 *
 * Quatre parcours passent par les deux mêmes routes (`start`, `callback`) : se connecter, confirmer une action sensible,
 * relier son compte, essayer les réglages. L'état du parcours vit dans un cookie scellé de 10 minutes, `SameSite=Lax`
 * (un cookie `Strict` n'arrive pas au retour d'un autre site) et effacé dès le retour : il ne sert qu'une fois.
 *
 * Personne ne reste enfermé dehors : sans SSO utilisable (licence échue, réglage incomplet, mode démo), la connexion par
 * mot de passe revient d'elle-même pour tous les comptes.
 */

/** Erreur du SSO : statut HTTP + code (`data.code`) traduit par l'interface. */
export function ssoError(statusCode: 409 | 422 | 502, code: SsoErrorCode, data: Record<string, unknown> = {}) {
  return createError({ statusCode, statusMessage: code, data: { code, ...data } })
}

// ─── État ────────────────────────────────────────────────────────────────────

export interface SsoContext {
  settings: StoredSso | null
  clientSecret: string | null
  /** D'où vient le secret client : NUXT_SSO_CLIENT_SECRET l'emporte sur celui de la base. */
  secretSource: 'env' | 'database' | null
  /** Ce qui empêche la connexion ; null quand elle fonctionne. */
  unavailable: SsoUnavailableReason | null
  /** Permis par l'usage déclaré « évaluation », sans licence. */
  evaluation: boolean
  /** Adresse de retour à déclarer chez le fournisseur ; null sans NUXT_SITE_URL. */
  redirectUri: string | null
}

/** Adresse de retour, tirée de NUXT_SITE_URL seulement : jamais de l'en-tête `Host`, que le client choisit. */
export function ssoRedirectUri(event: H3Event): string | null {
  const site = String(useRuntimeConfig(event).siteUrl ?? '').trim().replace(/\/+$/, '')
  if (!URL.canParse(site) || !/^https?:/.test(site)) return null
  return `${site}/api/auth/sso/callback`
}

export function ssoSecretFromEnv(event: H3Event): string | null {
  return String(useRuntimeConfig(event).sso?.clientSecret ?? '').trim() || null
}

/** Licence qui couvre le SSO, ou usage déclaré « évaluation » : essai complet, gratuit et sans clé (SO1). */
export async function ssoLicense(event: H3Event): Promise<{ allowed: boolean, evaluation: boolean }> {
  if (await licenseAllows(event, 'sso')) return { allowed: true, evaluation: false }
  const evaluation = (await readLicenseUsage())?.usage === 'evaluation'
  return { allowed: evaluation, evaluation }
}

async function readSsoContext(event: H3Event): Promise<SsoContext> {
  const redirectUri = ssoRedirectUri(event)
  const base = { settings: null, clientSecret: null, secretSource: ssoSecretFromEnv(event) ? 'env' as const : null, evaluation: false, redirectUri }
  if (demoEnabled()) return { ...base, unavailable: 'demo' }

  const settings = await readStoredSso(await usePrisma())
  if (!settings) return { ...base, unavailable: 'not_configured' }
  const fromEnv = ssoSecretFromEnv(event)
  const clientSecret = fromEnv ?? (settings.secret ? openSsoSecret(settings.secret, useRuntimeConfig(event).mfa?.encryptionKey) : null)
  const secretSource = fromEnv ? 'env' as const : settings.secret ? 'database' as const : null
  const { allowed, evaluation } = await ssoLicense(event)

  let unavailable: SsoUnavailableReason | null = null
  if (!redirectUri) unavailable = 'site_url'
  else if (!allowed) unavailable = 'license'
  else if (!clientSecret) unavailable = secretSource ? 'secret_unreadable' : 'secret_missing'
  else if (!settings.enabled) unavailable = 'disabled'
  return { settings, clientSecret, secretSource, unavailable, evaluation, redirectUri }
}

/** État du SSO, lu une fois par requête (`fresh` : après un changement des réglages). */
export function ssoContext(event: H3Event, options: { fresh?: boolean } = {}): Promise<SsoContext> {
  if (options.fresh || !event.context.sso) event.context.sso = readSsoContext(event)
  return event.context.sso as Promise<SsoContext>
}

type ReadySso = SsoContext & { settings: StoredSso, clientSecret: string, redirectUri: string }

/** Réglages utilisables pour ce parcours (l'essai se fait avant l'activation), ou la raison de l'empêchement. */
async function readySso(event: H3Event, purpose: SsoPurpose): Promise<{ sso: ReadySso } | { reason: SsoUnavailableReason }> {
  const sso = await ssoContext(event)
  if (sso.unavailable && !(purpose === 'test' && sso.unavailable === 'disabled')) return { reason: sso.unavailable }
  return { sso: sso as ReadySso }
}

function ssoClient({ settings, clientSecret, redirectUri }: ReadySso) {
  return useSsoClient({
    issuer: settings.issuer,
    clientId: settings.clientId,
    clientSecret,
    allowInsecure: isLoopbackUrl(settings.issuer) && isLoopbackUrl(redirectUri),
  })
}

// ─── Mot de passe réservé aux comptes de secours (SO15, SO17) ────────────────

/** La connexion par mot de passe est-elle réservée aux comptes de secours ? Jamais si le SSO ne peut pas servir. */
export async function passwordLoginRestricted(event: H3Event): Promise<boolean> {
  const { settings, unavailable } = await ssoContext(event)
  return unavailable === null && settings?.passwordLogin === 'emergency'
}

export async function passwordLoginAllowed(event: H3Event, user: Pick<User, 'emergencyLogin'>): Promise<boolean> {
  return user.emergencyLogin || !await passwordLoginRestricted(event)
}

/** Comptes de secours par lesquels un administrateur peut entrer, double authentification comprise. */
export async function countEmergencyAccounts(event: H3Event): Promise<number> {
  const prisma = await usePrisma()
  return prisma.user.count({ where: { ...EMERGENCY_ACCOUNT_WHERE, ...(mfaAvailable(event) ? { mfaSecret: { not: null } } : {}) } })
}

/** Refuse de retirer le dernier compte de secours tant que le mot de passe leur est réservé : 409 SSO_EMERGENCY_LAST. */
export async function assertEmergencyAccessKept(event: H3Event, target: User, change: { role?: User['role'], isActive?: boolean, emergencyLogin?: boolean, delete?: boolean }): Promise<void> {
  const removed = change.delete === true || change.isActive === false || change.emergencyLogin === false || (change.role !== undefined && change.role !== 'ADMIN')
  if (!removed || !target.emergencyLogin || !await passwordLoginRestricted(event)) return
  // Un compte de secours sans mot de passe n'ouvrait déjà rien : le retirer ne change rien.
  if (target.role !== 'ADMIN' || !target.isActive || !target.passwordHash) return
  const prisma = await usePrisma()
  if (await prisma.user.count({ where: { ...EMERGENCY_ACCOUNT_WHERE, id: { not: target.id } } }) === 0) throw ssoError(409, 'SSO_EMERGENCY_LAST')
}

/** Journal d'audit et e-mail aux administrateurs après la connexion d'un compte de secours. */
export async function reportEmergencyLogin(event: H3Event, user: User): Promise<void> {
  if (!await passwordLoginRestricted(event)) return
  event.context.authUser = user
  await recordAudit(event, { action: 'user.emergency_login', targetType: 'user', targetId: user.id, data: { label: user.email } })
  if (!mailEnabled(event)) return
  const prisma = await usePrisma()
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true, email: true, locale: true } })
  const site = (useRuntimeConfig(event).siteUrl || getRequestURL(event).origin).replace(/\/+$/, '')
  // Sans attendre : la connexion ne dépend pas du serveur d'e-mails (chaque échec est journalisé).
  void Promise.all(admins.map(async (admin) => {
    const locale: EmailLocale = (EMAIL_LOCALES as readonly string[]).includes(admin.locale) ? admin.locale as EmailLocale : 'fr'
    try {
      await sendMail(event, emergencyLoginMail({ locale, to: admin.email, account: user.email, date: new Date(), site }))
    }
    catch (error) {
      log.error('mail.emergency_login.failed', { userId: admin.id }, withoutStack(error))
    }
  }))
}

// ─── Parcours ────────────────────────────────────────────────────────────────

interface SsoFlow {
  purpose: SsoPurpose
  state: string
  nonce: string
  codeVerifier: string
  /** Compte connecté au départ (tous les parcours sauf la connexion). */
  userId?: string
  /** Page demandée avant la connexion. */
  redirect?: string
  /** Confirmation : faire confiance à cet appareil. */
  trustDevice?: boolean
  startedAt: number
  expiresAt: number
}

const FLOW_COOKIE: SealedCookie = { name: 'surge-media-sso', purpose: 'surge-media:sso-flow', maxAge: SSO_FLOW_SECONDS, path: '/api/auth/sso', sameSite: 'lax' }

/** Page où finit chaque parcours, avec `?sso=<code>`. La confirmation se fait dans une petite fenêtre. */
const RESULT_PAGES: Record<SsoPurpose, string> = { login: '/login', confirm: '/sso/done', link: '/admin/account', test: '/admin/settings' }

/** Adresse de fin d'un parcours : code connu seulement, jamais un texte du fournisseur. */
export function ssoResultPath(purpose: SsoPurpose, code: SsoResultCode, redirect?: string): string {
  const query = new URLSearchParams({ sso: code })
  if (purpose === 'login' && redirect && redirect !== '/admin') query.set('redirect', redirect)
  return `${RESULT_PAGES[purpose]}?${query}`
}

/** Refus, inscrit au journal du serveur : raison précise et identifiant du compte, jamais d'adresse e-mail. */
function logRefusal(purpose: SsoPurpose, reason: string, detail: string | null = null, userId?: string): void {
  log.warn('account.sso.refused', { purpose, reason: detail ? `${reason} (${detail})` : reason, ...(userId ? { userId } : {}) })
}

/**
 * Prépare un parcours : cookie scellé posé, adresse du fournisseur rendue. 409 SSO_UNAVAILABLE (avec `reason`) ou 502
 * SSO_PROVIDER_UNREACHABLE.
 */
export async function startSsoFlow(event: H3Event, purpose: SsoPurpose, flow: Pick<SsoFlow, 'userId' | 'redirect' | 'trustDevice'> = {}, switchAccount = false): Promise<string> {
  const ready = await readySso(event, purpose)
  if ('reason' in ready) throw ssoError(409, 'SSO_UNAVAILABLE', { reason: ready.reason })
  const { settings, redirectUri } = ready.sso
  try {
    const { url, ...secrets } = await buildSsoAuthorization(await ssoClient(ready.sso), { redirectUri, settings, purpose, switchAccount })
    const startedAt = Date.now()
    await writeSealedCookie<SsoFlow>(event, FLOW_COOKIE, { ...flow, ...secrets, purpose, startedAt, expiresAt: startedAt + SSO_FLOW_SECONDS * 1000 })
    return url
  }
  catch (error) {
    if (!(error instanceof SsoProviderError)) throw error
    logRefusal(purpose, error.reason, error.detail, flow.userId)
    throw ssoError(502, 'SSO_PROVIDER_UNREACHABLE', { reason: error.reason, detail: error.detail })
  }
}

/** Fin d'un parcours : page à ouvrir ; `failed` compte pour la limite d'essais. */
export interface SsoFlowEnd { location: string, failed: boolean }

/** Le fournisseur prouve-t-il une saisie faite pendant ce parcours ? */
function provesReauthentication(profile: SsoProfile, flow: SsoFlow): boolean {
  if (!profile.authTime) return false
  const skew = SSO_CLOCK_SKEW_SECONDS * 1000
  return profile.authTime.getTime() >= flow.startedAt - skew && profile.authTime.getTime() <= Date.now() + skew
}

/** Retour du fournisseur : contrôle la réponse, puis termine le parcours commencé dans ce navigateur. */
export async function finishSsoFlow(event: H3Event): Promise<SsoFlowEnd> {
  const flow = await readSealedCookie<SsoFlow>(event, FLOW_COOKIE)
  await clearSealedCookie(event, FLOW_COOKIE)
  const purpose = flow?.purpose ?? 'login'
  const end = (code: SsoResultCode, failed = true): SsoFlowEnd => ({ location: ssoResultPath(purpose, code, flow?.redirect), failed })
  const query = new URL(event.path, 'http://localhost').searchParams
  if (!flow || query.getAll('state').length !== 1 || query.get('state') !== flow.state) return end('expired')

  const ready = await readySso(event, purpose)
  if ('reason' in ready) {
    logRefusal(purpose, ready.reason, null, flow.userId)
    return end('unavailable')
  }
  const { sso } = ready

  // Tous les parcours sauf la connexion appartiennent au compte qui les a commencés.
  let current: User | null = null
  if (purpose !== 'login') {
    current = await resolveSession(await getUserSession(event))
    if (!current || current.id !== flow.userId || (purpose === 'test' && !hasPermission(current.role, 'settings:manage'))) return end('signed_out')
    event.context.authUser = current
  }

  let claims: SsoClaims
  try {
    const callback = new URL(sso.redirectUri)
    callback.search = query.toString()
    claims = await exchangeSsoCode(await ssoClient(sso), callback, flow, sso.settings)
  }
  catch (error) {
    if (!(error instanceof SsoProviderError)) throw error
    logRefusal(purpose, error.reason, error.detail, flow.userId)
    if (purpose === 'test') {
      await writeSsoTest(await usePrisma(), failedTest(flow.userId!, error.reason, error.detail))
      return end('tested', false)
    }
    return end(error.reason === 'access_denied' ? 'denied' : 'provider_error')
  }

  const profile = ssoProfile(claims, sso.settings)
  switch (purpose) {
    case 'login': return finishLogin(event, sso.settings, profile, flow, end)
    case 'confirm': return finishConfirmation(event, sso.settings, profile, flow, current!, end)
    case 'link': return finishLink(event, sso.settings, profile, current!, end)
    case 'test': return finishTest(sso.settings, claims, profile, current!, end)
  }
}

type End = (code: SsoResultCode, failed?: boolean) => SsoFlowEnd

async function finishLogin(event: H3Event, settings: StoredSso, profile: SsoProfile, flow: SsoFlow, end: End): Promise<SsoFlowEnd> {
  const prisma = await usePrisma()
  for (let attempt = 0; ; attempt++) {
    const plan = await planSsoAccount(prisma, settings, profile)
    if (plan.action === 'refuse') {
      logRefusal('login', plan.reason, null, plan.userId)
      return end(plan.code)
    }
    try {
      const result = await applySsoAccountPlan(prisma, plan, profile)
      if (result.previousRole) invalidateUserCredentials(result.user.id)
      if (plan.action !== 'create' && plan.roleKept) log.warn('account.sso.role_kept', { userId: result.user.id })
      await startSession(event, result.user, { identityId: result.identityId, verifiedAt: profile.authTime })
      event.context.authUser = result.user
      await auditSsoLogin(event, result)
      return { location: safeAdminRedirect(flow.redirect), failed: false }
    }
    catch (error) {
      // Deux premières connexions simultanées : l'autre a créé le compte ou le lien, le second plan le retrouve.
      if (attempt > 0 || !isUniqueViolation(error)) throw error
    }
  }
}

async function auditSsoLogin(event: H3Event, { user, created, linked, previousRole }: Awaited<ReturnType<typeof applySsoAccountPlan>>): Promise<void> {
  const target = { targetType: 'user', targetId: user.id } as const
  if (created) await recordAudit(event, { action: 'user.created', ...target, data: { label: user.email, role: user.role, by: 'sso' } })
  else if (linked) await recordAudit(event, { action: 'user.sso_linked', ...target, data: { label: user.email, by: 'sso' } })
  if (previousRole) await recordAudit(event, { action: 'user.updated', ...target, data: { label: user.email, changes: { role: { from: previousRole, to: user.role } }, by: 'sso' } })
}

async function finishConfirmation(event: H3Event, settings: StoredSso, profile: SsoProfile, flow: SsoFlow, user: User, end: End): Promise<SsoFlowEnd> {
  const prisma = await usePrisma()
  const identity = await prisma.userIdentity.findUnique({ where: { identityKey: identityKey(profile.issuer, profile.subject) }, select: { userId: true } })
  if (identity?.userId !== user.id) {
    logRefusal('confirm', 'identity_mismatch', null, user.id)
    return end('identity_mismatch')
  }
  if (settings.reauth === 'login' && !provesReauthentication(profile, flow)) {
    logRefusal('confirm', profile.authTime ? 'auth_time_old' : 'auth_time_missing', null, user.id)
    return end('reauth_unproven')
  }
  await markPasswordVerified(event)
  if (flow.trustDevice && configuredTrustedDeviceDays(event) > 0) {
    await trustDevice(event, user)
    await recordAudit(event, { action: 'user.device_trusted', targetType: 'user', targetId: user.id, data: { label: user.email, days: configuredTrustedDeviceDays(event) } })
  }
  return end('confirmed', false)
}

async function finishLink(event: H3Event, settings: StoredSso, profile: SsoProfile, user: User, end: End): Promise<SsoFlowEnd> {
  const prisma = await usePrisma()
  const key = identityKey(profile.issuer, profile.subject)
  const existing = await prisma.userIdentity.findUnique({ where: { identityKey: key }, select: { userId: true } })
  if (existing) {
    if (existing.userId === user.id) return end('linked', false)
    logRefusal('link', 'identity_taken', null, user.id)
    return end('identity_taken')
  }
  // Une identité par compte et par fournisseur ; Google : toujours une organisation autorisée (SO9).
  if (await findSsoIdentity(user.id, profile.issuer)) return end('identity_taken')
  if (isGoogleIssuer(profile.issuer) && !settings.domains.includes(profile.hostedDomain ?? '')) {
    logRefusal('link', 'hosted_domain', null, user.id)
    return end('domain_refused')
  }
  try {
    await prisma.$transaction(tx => linkIdentity(tx, user.id, profile))
  }
  catch (error) {
    if (!isUniqueViolation(error)) throw error
    return end('identity_taken')
  }
  await recordAudit(event, { action: 'user.sso_linked', targetType: 'user', targetId: user.id, data: { label: user.email, by: 'self' } })
  return end('linked', false)
}

async function finishTest(settings: StoredSso, claims: SsoClaims, profile: SsoProfile, user: User, end: End): Promise<SsoFlowEnd> {
  const prisma = await usePrisma()
  await writeSsoTest(prisma, successfulTest(user.id, claims, profile, await planSsoAccount(prisma, settings, profile)))
  // Réglages changés pendant l'essai : il ne prouve rien pour les nouveaux.
  const latest = await readStoredSso(prisma)
  if (latest && latest.secret === settings.secret && !connectionChanged(settings, latest)) {
    await writeStoredSso(prisma, { ...latest, testedAt: new Date().toISOString() })
  }
  return end('tested', false)
}

// ─── Identités d'un compte ───────────────────────────────────────────────────

/** Identité d'un compte chez ce fournisseur (celui des réglages), ou null. */
export async function findSsoIdentity(userId: string, issuer: string): Promise<UserIdentity | null> {
  const prisma = await usePrisma()
  return prisma.userIdentity.findFirst({ where: { userId, issuer: issuer.slice(0, 191) }, orderBy: { createdAt: 'desc' } })
}

/** Délie toutes les identités d'un compte ; `sessions` : ferme aussi les sessions qu'elles ont ouvertes. */
export async function unlinkSsoIdentities(userId: string, options: { sessions: boolean }): Promise<number> {
  const prisma = await usePrisma()
  const operations: Prisma.PrismaPromise<Prisma.BatchPayload>[] = [prisma.userIdentity.deleteMany({ where: { userId } })]
  if (options.sessions) operations.unshift(prisma.session.deleteMany({ where: { userId, identityId: { not: null } } }))
  return (await prisma.$transaction(operations)).at(-1)!.count
}

/** Le rôle de ce compte vient-il du fournisseur ? Il se change alors chez lui. */
export async function roleManagedBySso(event: H3Event, userId: string): Promise<boolean> {
  const { settings, unavailable } = await ssoContext(event)
  return unavailable === null && settings?.roleMode === 'claim' && await findSsoIdentity(userId, settings.issuer) !== null
}

/** Une invitation peut-elle aboutir par le SSO seul ? Mêmes conditions que la liaison par adresse (SO7). */
export function ssoInvitationReachable(settings: StoredSso, input: { email: string, role: User['role'] }): boolean {
  return input.role !== 'ADMIN' && emailDomainAllowed(input.email, settings.domains)
}

// ─── Réglages (GET, PUT et DELETE /api/admin/sso) ────────────────────────────

/** Ce que voit l'administrateur : jamais le secret, seulement d'où il vient et s'il se lit. */
export async function ssoAdminView(event: H3Event, user: User) {
  const { settings: stored, clientSecret, secretSource, unavailable, evaluation, redirectUri } = await ssoContext(event, { fresh: true })
  const { allowed: licensed } = await ssoLicense(event)
  const prisma = await usePrisma()
  const { secret: _secret, testedAt = null, ...settings } = stored ?? { secret: null }
  const linkedHere = { identities: stored ? { some: { issuer: stored.issuer.slice(0, 191) } } : { some: {} } } satisfies Prisma.UserWhereInput
  const [linked, unlinkedAdmins, withoutPassword, emergency, identity, test] = await Promise.all([
    prisma.user.count({ where: { isActive: true, ...linkedHere } }),
    // Administrateurs qui ne pourraient plus entrer si le mot de passe était réservé aux comptes de secours.
    prisma.user.count({ where: { isActive: true, role: 'ADMIN', emergencyLogin: false, NOT: linkedHere } }),
    // Comptes que l'arrêt du SSO laisserait sans moyen de connexion.
    prisma.user.count({ where: { isActive: true, passwordHash: null, identities: { some: {} } } }),
    countEmergencyAccounts(event),
    stored ? findSsoIdentity(user.id, stored.issuer) : null,
    readSsoTest(prisma, user.id),
  ])
  return {
    active: unavailable === null,
    unavailable,
    evaluation,
    /** Licence ou évaluation : permet d'activer, à savoir avant de remplir les réglages. */
    licensed: licensed && !demoEnabled(),
    redirectUri,
    settings: stored ? settings as SsoSettings : null,
    secret: { source: secretSource, readable: clientSecret !== null, encryptionKey: mfaAvailable(event) },
    testedAt,
    test: test && { ...test, userId: undefined },
    selfLinked: identity !== null,
    accounts: { linked, unlinkedAdmins, withoutPassword, emergency },
  }
}
