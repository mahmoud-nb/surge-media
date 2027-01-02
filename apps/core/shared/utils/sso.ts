/**
 * Connexion par le fournisseur d'identité (SSO, OpenID Connect) : constantes et règles partagées par le serveur et
 * l'interface (architecture : .claude/architecture-sso.md). Fonctions pures, testées (tests/sso.test.ts).
 */

/** Durée d'un parcours chez le fournisseur (secondes) : au-delà, il faut recommencer. */
export const SSO_FLOW_SECONDS = 10 * 60
/** Écart d'horloge toléré avec le fournisseur (secondes), comme la bibliothèque OpenID Connect. */
export const SSO_CLOCK_SKEW_SECONDS = 30
/** Rappel avant la fin du secret client (jours). */
export const SSO_SECRET_REMINDER_DAYS = 30

/** Raison d'un parcours : se connecter, confirmer une action sensible, relier son compte, essayer les réglages. */
export const SSO_PURPOSES = ['login', 'confirm', 'link', 'test'] as const
export type SsoPurpose = (typeof SSO_PURPOSES)[number]

/** Rôle des comptes : réglé à la main dans SurgeMedia, ou déduit d'une revendication du fournisseur. */
export const SSO_ROLE_MODES = ['manual', 'claim'] as const
export type SsoRoleMode = (typeof SSO_ROLE_MODES)[number]

/**
 * Confirmation d'une action sensible : `login` = nouvelle saisie exigée et prouvée (`auth_time`) ; `round_trip` = un
 * nouveau passage chez le fournisseur suffit, pour ceux qui ne savent pas imposer la saisie (Google).
 */
export const SSO_REAUTH_MODES = ['login', 'round_trip'] as const
export type SsoReauthMode = (typeof SSO_REAUTH_MODES)[number]

/** Connexion par mot de passe quand le SSO est actif : tous les comptes, ou les comptes de secours seulement. */
export const SSO_PASSWORD_LOGIN = ['all', 'emergency'] as const
export type SsoPasswordLogin = (typeof SSO_PASSWORD_LOGIN)[number]

/** Pourquoi la connexion par le fournisseur n'est pas proposée. */
export const SSO_UNAVAILABLE_REASONS = [
  'demo', // mode démo
  'not_configured', // aucun réglage enregistré
  'site_url', // NUXT_SITE_URL absente : adresse de retour inconnue
  'license', // ni licence qui la couvre, ni usage déclaré « évaluation »
  'secret_missing', // aucun secret client
  'secret_unreadable', // secret en base illisible (clé de chiffrement absente ou changée)
  'disabled', // réglée mais pas activée
] as const
export type SsoUnavailableReason = (typeof SSO_UNAVAILABLE_REASONS)[number]

/** Codes d'erreur des routes (`data.code`), traduits par l'interface. */
export const SSO_ERROR_CODES = [
  'SSO_UNAVAILABLE', // 409, avec `reason` (SSO_UNAVAILABLE_REASONS)
  'SSO_ENCRYPTION_KEY_MISSING', // 409 : NUXT_MFA_ENCRYPTION_KEY absente, secret impossible à enregistrer
  'SSO_ISSUER_INSECURE', // 422 : http:// permis seulement entre deux adresses de cet ordinateur
  'SSO_PROVIDER_UNREACHABLE', // 502 : adresse du fournisseur injoignable ou réponse inattendue
  'SSO_TEST_REQUIRED', // 409 : essai réussi exigé avant l'activation, ou après un changement de fournisseur
  'SSO_SELF_NOT_LINKED', // 409 : l'administrateur doit d'abord relier son propre compte
  'SSO_EMERGENCY_REQUIRED', // 409 : aucun compte de secours utilisable (administrateur, mot de passe, double authentification)
  'SSO_EMERGENCY_LAST', // 409 : l'opération retirerait le dernier compte de secours
  'SSO_ALREADY_LINKED', // 409 : ce compte est déjà relié
  'SSO_NOT_LINKED', // 409 : ce compte n'est pas relié
  'SSO_ONLY_METHOD', // 409 : délier retirerait le seul moyen de se connecter
  'SSO_ROLE_MANAGED', // 409 : le rôle vient du fournisseur, il se change chez lui
  'SSO_PASSWORD_RESTRICTED', // 409 : la connexion par mot de passe est réservée aux comptes de secours
  'SSO_INVITATION_UNREACHABLE', // 409 : le compte invité ne pourrait jamais se connecter
] as const
export type SsoErrorCode = (typeof SSO_ERROR_CODES)[number]

/** Fin d'un parcours, dans l'adresse de retour (`?sso=<code>`) : jamais le texte envoyé par le fournisseur. */
export const SSO_RESULT_CODES = [
  'confirmed', // identité confirmée : l'action sensible peut reprendre
  'linked', // compte relié
  'tested', // essai terminé : résultat dans GET /api/admin/sso
  'unavailable', // SSO arrêté, ou licence qui ne le couvre plus
  'expired', // parcours trop long, déjà utilisé, ou commencé dans un autre navigateur
  'denied', // l'utilisateur a annulé chez le fournisseur, ou celui-ci lui refuse l'application
  'provider_error', // fournisseur injoignable ou réponse refusée (détail dans le journal du serveur)
  'rate_limited',
  'domain_refused', // domaine de l'adresse non autorisé
  'email_unverified', // adresse absente ou non certifiée par le fournisseur
  'no_account', // aucun compte, et création automatique arrêtée
  'link_required', // compte existant à relier soi-même : se connecter par mot de passe, puis « Mon compte »
  'account_inactive',
  'no_role', // aucun groupe ne correspond à un rôle
  'identity_taken', // cette identité est reliée à un autre compte
  'identity_mismatch', // confirmation faite avec une autre identité que celle du compte connecté
  'reauth_unproven', // le fournisseur n'a pas prouvé une nouvelle saisie
  'signed_out', // session SurgeMedia terminée pendant le parcours
] as const
export type SsoResultCode = (typeof SSO_RESULT_CODES)[number]

/** Résultat d'un essai des réglages, gardé une heure (server/lib/sso/settings.ts). */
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
    action: 'sign-in' | 'link' | 'create' | 'refuse'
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

const LOOPBACK_HOST = /^(?:localhost|(?:[a-z0-9-]+\.)+localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i

/** L'adresse désigne-t-elle cet ordinateur ? (`http://` n'y passe par aucun réseau.) */
export function isLoopbackUrl(value: string): boolean {
  try {
    return LOOPBACK_HOST.test(new URL(value).hostname)
  }
  catch {
    return false
  }
}

const DISCOVERY_SUFFIX = '/.well-known/openid-configuration'

/**
 * Adresse du fournisseur (« issuer ») telle que saisie → forme gardée, ou null si elle est invalide : `https://` (ou
 * `http://` sur la boucle locale), sans identifiants, paramètres ni fragment. L'adresse du document de découverte,
 * souvent copiée à la place, est ramenée à celle du fournisseur.
 */
export function normalizeSsoIssuer(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  }
  catch {
    return null
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackUrl(url.href))) return null
  if (url.username || url.password || url.search || url.hash || !url.hostname) return null
  let href = url.href
  if (href.endsWith(DISCOVERY_SUFFIX)) href = href.slice(0, -DISCOVERY_SUFFIX.length)
  // « https://accounts.google.com » : sans la barre que l'analyseur d'adresses ajoute. Un chemin garde la sienne (Auth0).
  return new URL(href).pathname === '/' && !input.trim().endsWith('/') ? href.replace(/\/$/, '') : href
}

/** Fournisseur Google : domaine obligatoire, vérifié sur `hd` ; `prompt=login` inconnu. */
export function isGoogleIssuer(issuer: string): boolean {
  try {
    return new URL(issuer).hostname === 'accounts.google.com'
  }
  catch {
    return false
  }
}

const MICROSOFT_HOSTS = new Set(['login.microsoftonline.com', 'login.microsoftonline.us', 'login.partner.microsoftonline.cn'])
/** Locataires communs à toutes les organisations, et celui des comptes personnels. */
const MICROSOFT_SHARED_TENANTS = new Set(['common', 'organizations', 'consumers', '9188040d-6c67-4c5b-b112-36a304b66dad'])

export function isMicrosoftIssuer(issuer: string): boolean {
  try {
    return MICROSOFT_HOSTS.has(new URL(issuer).hostname)
  }
  catch {
    return false
  }
}

/** Adresse Microsoft ouverte à toutes les organisations (`common`…) : refusée, il faut celle du locataire. */
export function isSharedMicrosoftIssuer(issuer: string): boolean {
  return isMicrosoftIssuer(issuer) && MICROSOFT_SHARED_TENANTS.has(new URL(issuer).pathname.split('/')[1]?.toLowerCase() ?? '')
}

/** Domaine d'une adresse e-mail, en minuscules ; null si elle n'en a pas. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@')
  return at > 0 && at < email.length - 1 ? email.slice(at + 1).toLowerCase() : null
}

/** Adresse dans un des domaines autorisés ? Comparaison exacte : un sous-domaine se déclare à part. */
export function emailDomainAllowed(email: string, domains: readonly string[]): boolean {
  const domain = emailDomain(email)
  return domain !== null && domains.includes(domain)
}

/**
 * Jours avant la fin du secret client (`AAAA-MM-JJ`, UTC) : 0 le dernier jour, négatif une fois passé ; null sans date.
 */
export function ssoSecretDaysLeft(expiresAt: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null
  const end = Date.parse(`${expiresAt}T00:00:00Z`)
  return Number.isNaN(end) ? null : Math.round((end - Math.floor(now / 86_400_000) * 86_400_000) / 86_400_000)
}
