import { type SsoSettings, type StoredSso, storedSsoSchema } from '#shared/schemas/sso'
import type { SsoResultCode } from '#shared/utils/sso'
import type { PrismaClient } from '../../generated/prisma/client'
import { openSecret, SecretBoxError, sealSecret } from '../crypto/secret-box'
import { log } from '../log'
import type { SsoClaims, SsoProfile } from './claims'
import type { SsoAccountPlan } from './accounts'

/**
 * Réglages du SSO en base (`Setting` `sso`) : secret client chiffré (boîte commune des secrets, contexte propre), date
 * du dernier essai réussi. Résultat du dernier essai (`ssoTest`), lu une fois par la page des réglages.
 */

const SETTING_KEY = 'sso'
const TEST_SETTING_KEY = 'ssoTest'
const SECRET_CONTEXT = 'surge-media/sso/v1'
/** Le résultat d'un essai contient des données de son auteur : il n'est pas gardé. */
const TEST_RESULT_MS = 60 * 60_000

type Database = Pick<PrismaClient, 'setting'>

export function sealSsoSecret(secret: string, keyMaterial: string | undefined): string {
  return sealSecret(Buffer.from(secret), SETTING_KEY, keyMaterial, SECRET_CONTEXT)
}

/** Secret client en clair ; null s'il est illisible (clé de chiffrement absente ou changée). */
export function openSsoSecret(sealed: string, keyMaterial: string | undefined): string | null {
  try {
    return openSecret(sealed, SETTING_KEY, keyMaterial, SECRET_CONTEXT).toString('utf8')
  }
  catch (error) {
    if (!(error instanceof SecretBoxError)) throw error
    return null
  }
}

export async function readStoredSso(prisma: Database): Promise<StoredSso | null> {
  const value = (await prisma.setting.findUnique({ where: { key: SETTING_KEY } }))?.value
  if (value === undefined || value === null) return null
  const parsed = storedSsoSchema.safeParse(value)
  if (!parsed.success) log.error('account.sso.settings_invalid', { fields: [...new Set(parsed.error.issues.map(issue => String(issue.path[0] ?? '')))].join(', ') })
  return parsed.data ?? null
}

export async function writeStoredSso(prisma: Database, value: StoredSso): Promise<void> {
  await prisma.setting.upsert({ where: { key: SETTING_KEY }, create: { key: SETTING_KEY, value }, update: { value } })
}

export async function deleteStoredSso(prisma: Database): Promise<boolean> {
  const { count } = await prisma.setting.deleteMany({ where: { key: { in: [SETTING_KEY, TEST_SETTING_KEY] } } })
  return count > 0
}

/** Réglages qui changent le dialogue avec le fournisseur : un nouvel essai est alors nécessaire. */
export function connectionChanged(previous: SsoSettings | null, next: SsoSettings): boolean {
  return !previous || previous.issuer !== next.issuer || previous.clientId !== next.clientId || [...previous.scopes].sort().join(' ') !== [...next.scopes].sort().join(' ')
}

/** Champs modifiés, pour le journal d'audit (jamais la valeur du secret). */
export function changedSsoFields(previous: SsoSettings | null, next: SsoSettings, secretChanged: boolean): string[] {
  const fields = (Object.keys(next) as string[]).filter(key => !['secret', 'testedAt', 'clientSecret'].includes(key))
  const changed = fields.filter(key => JSON.stringify(previous?.[key as keyof SsoSettings] ?? null) !== JSON.stringify(next[key as keyof SsoSettings]))
  return secretChanged ? [...changed, 'clientSecret'] : changed
}

// ─── Résultat d'un essai ─────────────────────────────────────────────────────

export interface SsoTestResult {
  at: string
  /** Administrateur qui a fait l'essai : lui seul voit le résultat. */
  userId: string
  /** Le fournisseur a répondu et son jeton est valable : l'activation est possible. */
  ok: boolean
  /** Échec chez le fournisseur : raison (SsoProviderReason) et code court. */
  failure: { reason: string, detail: string | null } | null
  /** Revendications reçues, raccourcies. */
  claims: { name: string, value: string }[]
  /** Ce que donnerait une connexion avec cette identité. */
  outcome: {
    action: SsoAccountPlan['action']
    code: SsoResultCode | null
    reason: string | null
    account: string | null
    role: string | null
    roleKept: boolean
  } | null
  email: string | null
  emailTrusted: boolean
  /** Le fournisseur donne la date de connexion : la confirmation des actions sensibles pourra être prouvée. */
  authTime: string | null
}

const CLAIM_MAX_LENGTH = 300
/** Sans intérêt pour l'administrateur : dates techniques, empreintes, anti-rejeu. */
const HIDDEN_CLAIMS = new Set(['nonce', 'at_hash', 'c_hash', 's_hash', 'jti', 'uti', 'rh', 'sid', 'session_state', 'exp', 'iat', 'nbf'])

export function displayClaims(claims: SsoClaims): { name: string, value: string }[] {
  return Object.entries(claims)
    .filter(([name, value]) => !HIDDEN_CLAIMS.has(name) && value !== undefined && value !== null)
    .slice(0, 50)
    .map(([name, value]) => {
      const text = typeof value === 'string' ? value : Array.isArray(value) && value.every(item => typeof item === 'string') ? value.join(', ') : JSON.stringify(value)
      return { name: name.slice(0, 100), value: text.length > CLAIM_MAX_LENGTH ? `${text.slice(0, CLAIM_MAX_LENGTH - 1)}…` : text }
    })
}

export function testOutcome(plan: SsoAccountPlan): NonNullable<SsoTestResult['outcome']> {
  if (plan.action === 'refuse') return { action: 'refuse', code: plan.code, reason: plan.reason, account: null, role: null, roleKept: false }
  if (plan.action === 'create') return { action: 'create', code: null, reason: null, account: plan.email, role: plan.role, roleKept: false }
  return { action: plan.action, code: null, reason: null, account: plan.user.email, role: plan.role, roleKept: plan.roleKept }
}

export function successfulTest(userId: string, claims: SsoClaims, profile: SsoProfile, plan: SsoAccountPlan): SsoTestResult {
  return {
    at: new Date().toISOString(),
    userId,
    ok: true,
    failure: null,
    claims: displayClaims(claims),
    outcome: testOutcome(plan),
    email: profile.email,
    emailTrusted: profile.emailTrusted,
    authTime: profile.authTime?.toISOString() ?? null,
  }
}

export function failedTest(userId: string, reason: string, detail: string | null): SsoTestResult {
  return { at: new Date().toISOString(), userId, ok: false, failure: { reason, detail }, claims: [], outcome: null, email: null, emailTrusted: false, authTime: null }
}

export async function writeSsoTest(prisma: Database, result: SsoTestResult): Promise<void> {
  const value = { ...result }
  await prisma.setting.upsert({ where: { key: TEST_SETTING_KEY }, create: { key: TEST_SETTING_KEY, value }, update: { value } })
}

/** Résultat de l'essai de cet administrateur, s'il date de moins d'une heure ; supprimé au-delà. */
export async function readSsoTest(prisma: Database, userId: string): Promise<SsoTestResult | null> {
  const result = (await prisma.setting.findUnique({ where: { key: TEST_SETTING_KEY } }))?.value as unknown as SsoTestResult | undefined
  if (!result) return null
  if (Date.now() - Date.parse(result.at) > TEST_RESULT_MS) {
    await clearSsoTest(prisma)
    return null
  }
  return result.userId === userId ? result : null
}

export async function clearSsoTest(prisma: Database): Promise<void> {
  await prisma.setting.deleteMany({ where: { key: TEST_SETTING_KEY } })
}
