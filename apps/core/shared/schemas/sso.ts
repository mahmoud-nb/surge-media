import { z } from 'zod'
import { isGoogleIssuer, isSharedMicrosoftIssuer, normalizeSsoIssuer, SSO_PASSWORD_LOGIN, SSO_REAUTH_MODES, SSO_ROLE_MODES } from '../utils/sso'
import { roleSchema } from './users'

/**
 * Réglages du SSO (.claude/architecture-sso.md § 9) : même schéma pour la saisie (PUT /api/admin/sso) et pour la
 * lecture de la base (`Setting` `sso`). Les messages sont des clés i18n (`validation.*`, `sso.validation.*`).
 */

export const SSO_NAME_MAX_LENGTH = 40
export const SSO_DOMAINS_MAX = 50
export const SSO_GROUPS_MAX = 100
const TEXT_MAX_LENGTH = 255

/** Libellés DNS séparés par des points (domaine internationalisé : forme `xn--…`), 253 caractères au plus. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/
/** Portée OAuth (RFC 6749, § 3.3). */
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]{1,100}$/
/** Toujours demandées, ou jamais (aucun accès permanent, SO23). */
const BUILT_IN_SCOPES = new Set(['openid', 'email', 'profile'])

const unique = <T>(items: T[]) => [...new Set(items)]
const shortText = z.string('validation.required').trim().min(1, 'validation.required').max(TEXT_MAX_LENGTH, 'validation.tooLong')

const issuerSchema = z.string('validation.required').trim().min(1, 'validation.required').max(191, 'validation.tooLong').transform((value, ctx) => {
  const issuer = normalizeSsoIssuer(value)
  if (issuer) return issuer
  ctx.addIssue({ code: 'custom', message: 'sso.validation.issuer' })
  return z.NEVER
})

export const ssoRoleMappingSchema = z.object({ value: shortText, role: roleSchema })
export type SsoRoleMapping = z.infer<typeof ssoRoleMappingSchema>

const settingsShape = z.object({
  /** Connexion proposée ; exige un essai réussi (SO21). */
  enabled: z.boolean('validation.required'),
  /** Nom affiché sur le bouton : « Se connecter avec … ». */
  name: z.string('validation.required').trim().min(1, 'validation.required').max(SSO_NAME_MAX_LENGTH, 'validation.tooLong'),
  issuer: issuerSchema,
  clientId: shortText,
  /** Dernier jour du secret client chez le fournisseur (AAAA-MM-JJ), pour le rappel. */
  secretExpiresAt: z.iso.date('validation.required').nullable(),
  /** Portées demandées en plus de `openid email profile`. */
  scopes: z.array(z.string().trim().regex(SCOPE, 'sso.validation.scope').refine(scope => scope !== 'offline_access', 'sso.validation.offline'))
    .max(20)
    .transform(scopes => unique(scopes.filter(scope => !BUILT_IN_SCOPES.has(scope)))),
  /** Domaines autorisés pour relier par adresse et créer un compte. */
  domains: z.array(z.string().trim().toLowerCase().transform(domain => domain.replace(/^@/, '')).pipe(z.string().regex(DOMAIN, 'sso.validation.domain')))
    .max(SSO_DOMAINS_MAX)
    .transform(unique),
  /** Les adresses de ce fournisseur sont sûres, même sans `email_verified` (Entra ID). */
  trustEmails: z.boolean(),
  autoCreate: z.boolean(),
  /** Revendication des groupes (`groups`, `roles`, `realm_access.roles`…) ; vide : non lue. */
  groupsClaim: z.string().trim().max(TEXT_MAX_LENGTH, 'validation.tooLong'),
  /** Groupes admis à la création automatique ; vide : pas de condition de groupe. */
  createGroups: z.array(shortText).max(SSO_GROUPS_MAX).transform(unique),
  roleMode: z.enum(SSO_ROLE_MODES),
  roleMapping: z.array(ssoRoleMappingSchema).max(SSO_GROUPS_MAX),
  reauth: z.enum(SSO_REAUTH_MODES),
  passwordLogin: z.enum(SSO_PASSWORD_LOGIN),
})
export type SsoSettings = z.infer<typeof settingsShape>

/** Règles entre champs ; `path` : le champ à corriger. */
export function ssoSettingsIssues(settings: SsoSettings): { path: (keyof SsoSettings), message: string }[] {
  const issues: { path: (keyof SsoSettings), message: string }[] = []
  // Adresse ouverte à toutes les organisations : n'importe quel client de Microsoft pourrait se présenter.
  if (isSharedMicrosoftIssuer(settings.issuer)) issues.push({ path: 'issuer', message: 'sso.validation.sharedTenant' })
  // Sans domaine, tout compte Google (Gmail compris) pourrait entrer.
  if (isGoogleIssuer(settings.issuer) && settings.domains.length === 0) issues.push({ path: 'domains', message: 'sso.validation.googleDomain' })
  const readsGroups = settings.roleMode === 'claim' || settings.createGroups.length > 0
  if (readsGroups && !settings.groupsClaim) issues.push({ path: 'groupsClaim', message: 'sso.validation.groupsClaim' })
  if (settings.roleMode === 'claim' && settings.roleMapping.length === 0) issues.push({ path: 'roleMapping', message: 'sso.validation.roleMapping' })
  if (settings.autoCreate && settings.domains.length === 0 && settings.createGroups.length === 0 && settings.roleMode !== 'claim') {
    issues.push({ path: 'autoCreate', message: 'sso.validation.createCondition' })
  }
  return issues
}

/** PUT /api/admin/sso : réglages complets ; `clientSecret` absent = inchangé. */
export const ssoSettingsSchema = settingsShape
  .extend({ clientSecret: z.string().trim().min(1, 'validation.required').max(2048, 'validation.tooLong').optional() })
  .superRefine((input, ctx) => {
    for (const { path, message } of ssoSettingsIssues(input)) ctx.addIssue({ code: 'custom', path: [path], message })
  })
export type SsoSettingsInput = z.input<typeof ssoSettingsSchema>

/** Valeur gardée en base : réglages, secret chiffré, date du dernier essai réussi. */
export const storedSsoSchema = settingsShape.extend({
  secret: z.string().nullable(),
  testedAt: z.iso.datetime().nullable(),
})
export type StoredSso = z.infer<typeof storedSsoSchema>

/** GET /api/auth/sso/start : seuls ces deux parcours commencent par une adresse ; les autres par une requête POST. */
export const ssoStartQuerySchema = z.object({
  purpose: z.enum(['login', 'confirm']).catch('login'),
  redirect: z.string().max(2048).optional().catch(undefined),
  trustDevice: z.stringbool().catch(false),
  /** Connexion : demander un autre compte que celui déjà ouvert chez le fournisseur. */
  switchAccount: z.stringbool().catch(false),
})
