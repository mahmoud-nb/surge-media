import type { SsoRoleMapping, SsoSettings } from '#shared/schemas/sso'
import { emailSchema } from '#shared/schemas/auth'
import { ROLES, type Role } from '#shared/utils/permissions'
import { emailDomainAllowed, isGoogleIssuer, isMicrosoftIssuer } from '#shared/utils/sso'
import { EMAIL_LOCALES, type EmailLocale } from '#shared/utils/users'

/**
 * Lecture des revendications d'un jeton d'identité déjà vérifié (.claude/architecture-sso.md § 6). Fonctions pures,
 * testées (tests/sso.test.ts) : tout ce qui vient du fournisseur est contrôlé ici avant d'atteindre la base.
 */

export type SsoClaims = Record<string, unknown>

export interface SsoProfile {
  issuer: string
  subject: string
  email: string | null
  /** Adresse certifiée par le fournisseur, ou déclarée sûre par l'administrateur. */
  emailTrusted: boolean
  name: string | null
  locale: EmailLocale | null
  /** Organisation Google du compte (`hd`) ; null pour un compte personnel. */
  hostedDomain: string | null
  /** Valeurs de la revendication des groupes ; null si elle est absente ou incomplète. */
  groups: string[] | null
  /** Entra ID a remplacé la liste des groupes par un renvoi (plus de 200 groupes). */
  groupsOverage: boolean
  /** Dernière saisie chez le fournisseur ; null s'il ne la donne pas. */
  authTime: Date | null
}

function own(claims: SsoClaims, key: string): unknown {
  return Object.hasOwn(claims, key) ? claims[key] : undefined
}

function text(value: unknown, max = 191): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null
}

/**
 * Valeurs d'une revendication : d'abord son nom exact (Auth0 impose des noms en forme d'adresse, points compris), puis
 * un chemin (`realm_access.roles`). Une seule valeur vaut une liste d'un élément. Null si elle est absente ou d'une
 * autre forme : « pas d'information », à distinguer d'une liste vide.
 */
export function readClaimValues(claims: SsoClaims, path: string): string[] | null {
  if (!path) return null
  let value = own(claims, path)
  if (value === undefined) {
    value = path.split('.').reduce<unknown>(
      (current, key) => current && typeof current === 'object' && !Array.isArray(current) ? own(current as SsoClaims, key) : undefined,
      claims,
    )
  }
  if (typeof value === 'string') return value ? [value] : []
  if (!Array.isArray(value)) return null
  return value.filter((item): item is string => typeof item === 'string' && item !== '')
}

/** `_claim_names` d'Entra ID : la revendication n'est pas dans le jeton, seulement un renvoi vers une autre API. */
function isOverage(claims: SsoClaims, path: string): boolean {
  const names = own(claims, '_claim_names')
  return Boolean(path) && typeof names === 'object' && names !== null && Object.hasOwn(names, path)
}

/** Rôle le plus élevé parmi les groupes reçus (ROLES va du plus au moins élevé) ; null sans correspondance. */
export function mappedRole(groups: readonly string[] | null, mapping: readonly SsoRoleMapping[]): Role | null {
  if (!groups) return null
  const roles = new Set(mapping.filter(({ value }) => groups.includes(value)).map(({ role }) => role))
  return ROLES.find(role => roles.has(role)) ?? null
}

/** Revendications à compléter par `userinfo` quand le jeton d'identité ne les porte pas (Okta et Keycloak selon leurs réglages). */
export function missingClaims(claims: SsoClaims, settings: Pick<SsoSettings, 'groupsClaim' | 'roleMode' | 'createGroups'>): boolean {
  if (text(own(claims, 'email')) === null) return true
  const readsGroups = settings.roleMode === 'claim' || settings.createGroups.length > 0
  return readsGroups && !isOverage(claims, settings.groupsClaim) && readClaimValues(claims, settings.groupsClaim) === null
}

/**
 * Complète le jeton signé, qui l'emporte toujours, par `userinfo` : seulement l'adresse, le nom, la langue et les
 * groupes. Émetteur, identifiant, date de connexion et organisation Google viennent du jeton signé, ou manquent.
 */
export function mergeClaims(idToken: SsoClaims, userInfo: SsoClaims, groupsClaim: string): SsoClaims {
  const merged: SsoClaims = { ...idToken }
  // L'adresse et sa certification vont ensemble : jamais l'une du jeton et l'autre de `userinfo`.
  if (own(idToken, 'email') === undefined) {
    merged.email = own(userInfo, 'email')
    merged.email_verified = own(userInfo, 'email_verified')
  }
  for (const key of ['name', 'locale', 'preferred_username']) merged[key] ??= own(userInfo, key)
  if (groupsClaim && readClaimValues(idToken, groupsClaim) === null) {
    const groups = readClaimValues(userInfo, groupsClaim)
    if (groups) merged[groupsClaim] = groups
  }
  return merged
}

export function ssoProfile(claims: SsoClaims, settings: Pick<SsoSettings, 'groupsClaim' | 'trustEmails'>): SsoProfile {
  const issuer = String(claims.iss)
  let email = emailSchema.safeParse(own(claims, 'email')).data ?? null
  // Certains fournisseurs envoient le texte « true ».
  const verified = email !== null && [true, 'true'].includes(own(claims, 'email_verified') as never)
  // Entra ID sans adresse de messagerie : l'identifiant de connexion, dont le domaine appartient au locataire.
  if (!email && isMicrosoftIssuer(issuer)) email = emailSchema.safeParse(own(claims, 'preferred_username')).data ?? null
  const authTime = own(claims, 'auth_time')
  const language = text(own(claims, 'locale'))?.slice(0, 2).toLowerCase()
  return {
    issuer,
    subject: String(claims.sub),
    email,
    emailTrusted: email !== null && (verified || settings.trustEmails),
    name: text(own(claims, 'name')),
    locale: EMAIL_LOCALES.find(locale => locale === language) ?? null,
    hostedDomain: text(own(claims, 'hd'))?.toLowerCase() ?? null,
    groups: readClaimValues(claims, settings.groupsClaim),
    groupsOverage: isOverage(claims, settings.groupsClaim),
    authTime: typeof authTime === 'number' && Number.isFinite(authTime) && authTime > 0 ? new Date(authTime * 1000) : null,
  }
}

/**
 * Domaine admis pour relier par adresse ou créer un compte. Google : l'organisation (`hd`), jamais l'adresse, qu'un
 * compte personnel peut porter. Ailleurs : le domaine de l'adresse.
 */
export function profileDomainAllowed(profile: SsoProfile, domains: readonly string[]): boolean {
  if (isGoogleIssuer(profile.issuer)) return profile.hostedDomain !== null && domains.includes(profile.hostedDomain)
  return profile.email !== null && emailDomainAllowed(profile.email, domains)
}
