import { createHash } from 'node:crypto'
import * as oidc from 'openid-client'
import type { SsoSettings } from '#shared/schemas/sso'
import { isGoogleIssuer, isLoopbackUrl, isMicrosoftIssuer, SSO_CLOCK_SKEW_SECONDS, type SsoPurpose, type SsoReauthMode } from '#shared/utils/sso'
import { mergeClaims, missingClaims, type SsoClaims } from './claims'
import { createSsoFetch, SSO_TIMEOUT_SECONDS } from './http'

/**
 * Dialogue OpenID Connect avec le fournisseur (.claude/architecture-sso.md § 5) : découverte, demande de connexion
 * (code + PKCE, `state`, `nonce`), échange du code et contrôle du jeton d'identité par openid-client.
 *
 * **La signature du jeton est toujours vérifiée** (`enableNonRepudiationChecks`). Par défaut la bibliothèque ne le fait
 * pas pour ce flux et s'en remet à TLS : un essai du 2026-12-26 a accepté un jeton falsifié. Ne jamais retirer cette
 * option (tests/sso-provider.test.ts). Aucun jeton du fournisseur ne sort de ce fichier.
 */

export type SsoProviderReason
  = | 'unreachable' // pas de réponse, TLS refusé, adresse interdite, délai dépassé
    | 'discovery_invalid' // document de découverte absent, illisible, ou d'un autre émetteur
    | 'access_denied' // l'utilisateur a annulé, ou le fournisseur lui refuse l'application
    | 'authorization_error' // autre erreur renvoyée à la place du code
    | 'client_refused' // identifiant ou secret client refusé
    | 'code_refused' // code expiré, déjà utilisé, ou adresse de retour différente
    | 'token_rejected' // jeton d'identité absent, falsifié, expiré ou destiné à un autre
    | 'userinfo_failed'

/** Échec chez le fournisseur. `detail` : code court, sans donnée personnelle ni texte libre (journal, essai). */
export class SsoProviderError extends Error {
  constructor(readonly reason: SsoProviderReason, readonly detail: string | null = null) {
    super(`SSO provider: ${reason}${detail ? ` (${detail})` : ''}`)
    this.name = 'SsoProviderError'
  }
}

/** Code d'erreur court ; un texte libre du fournisseur ou du navigateur n'est jamais repris. */
function safeCode(value: unknown): string | null {
  return typeof value === 'string' && /^\w{1,64}$/.test(value) ? value : null
}

/** Classe une erreur d'openid-client. Son `cause` contient les revendications reçues : elle n'est jamais journalisée. */
function providerError(error: unknown, step: 'discovery' | 'token' | 'userinfo'): SsoProviderError {
  if (error instanceof SsoProviderError) return error
  if (error instanceof oidc.AuthorizationResponseError) {
    return error.error === 'access_denied' ? new SsoProviderError('access_denied') : new SsoProviderError('authorization_error', safeCode(error.error))
  }
  if (error instanceof oidc.ResponseBodyError) {
    if (error.error === 'invalid_client' || error.error === 'unauthorized_client') return new SsoProviderError('client_refused', error.error)
    return new SsoProviderError(error.error === 'invalid_grant' ? 'code_refused' : 'token_rejected', safeCode(error.error))
  }
  // 401 sans corps JSON : certains fournisseurs refusent ainsi le client.
  if (error instanceof oidc.WWWAuthenticateChallengeError) return new SsoProviderError(step === 'token' ? 'client_refused' : 'userinfo_failed')
  const code = safeCode((error as { code?: unknown } | null)?.code) ?? safeCode((error as { cause?: { code?: unknown } } | null)?.cause?.code)
  if (code === 'OAUTH_TIMEOUT' || code === 'OAUTH_ABORT') return new SsoProviderError('unreachable', 'TIMEOUT')
  // Hors des codes de la bibliothèque : réseau ou TLS (ECONNREFUSED, ENOTFOUND, CERT_HAS_EXPIRED…).
  if (!code?.startsWith('OAUTH_')) return new SsoProviderError('unreachable', code)
  return new SsoProviderError(step === 'discovery' ? 'discovery_invalid' : step === 'token' ? 'token_rejected' : 'userinfo_failed', code)
}

export interface SsoClientOptions {
  issuer: string
  clientId: string
  clientSecret: string
  /** `http://` permis : fournisseur et site tous deux sur cet ordinateur. */
  allowInsecure: boolean
  /** Résolution des noms (tests). */
  resolve?: Parameters<typeof createSsoFetch>[0]
}

/** Méthode d'authentification du client annoncée par le fournisseur ; sans annonce, `client_secret_basic` (OIDC Discovery § 3). */
function clientAuthentication(secret: string, supported: string[] | undefined): oidc.ClientAuth {
  return supported?.includes('client_secret_post') ? oidc.ClientSecretPost(secret) : oidc.ClientSecretBasic(secret)
}

/**
 * Page de connexion annoncée par le fournisseur : le navigateur y est envoyé tel quel, elle doit être en `https://`
 * (`http://` pour un essai local). La bibliothèque ne contrôle que les adresses qu'elle appelle elle-même.
 */
function browserAddressAllowed(address: string, allowInsecure: boolean): boolean {
  if (!URL.canParse(address)) return false
  return new URL(address).protocol === 'https:' || (allowInsecure && address.startsWith('http://') && isLoopbackUrl(address))
}

/** Découvre le fournisseur ; `SsoProviderError` s'il est injoignable ou répond pour un autre émetteur. */
export async function discoverSsoClient(options: SsoClientOptions): Promise<oidc.Configuration> {
  const fetch = createSsoFetch(options.resolve)
  const insecure = options.allowInsecure ? [oidc.allowInsecureRequests] : []
  try {
    const discovered = await oidc.discovery(new URL(options.issuer), options.clientId, undefined, oidc.None(), {
      execute: insecure,
      timeout: SSO_TIMEOUT_SECONDS,
      [oidc.customFetch]: fetch,
    })
    const server = discovered.serverMetadata()
    if (!server.authorization_endpoint || !server.token_endpoint || !server.jwks_uri) throw new SsoProviderError('discovery_invalid', 'MISSING_ENDPOINT')
    if (!browserAddressAllowed(server.authorization_endpoint, options.allowInsecure)) throw new SsoProviderError('discovery_invalid', 'INSECURE_ENDPOINT')
    const client = new oidc.Configuration(
      server,
      options.clientId,
      { [oidc.clockTolerance]: SSO_CLOCK_SKEW_SECONDS },
      clientAuthentication(options.clientSecret, server.token_endpoint_auth_methods_supported),
    )
    client.timeout = SSO_TIMEOUT_SECONDS
    client[oidc.customFetch] = fetch
    if (options.allowInsecure) oidc.allowInsecureRequests(client)
    oidc.enableNonRepudiationChecks(client)
    return client
  }
  catch (error) {
    throw providerError(error, 'discovery')
  }
}

// ─── Configuration gardée en mémoire ─────────────────────────────────────────

const CLIENT_CACHE_MS = 10 * 60_000
let cached: { key: string, at: number, client: Promise<oidc.Configuration> } | undefined

/** Fournisseur découvert, gardé 10 minutes par processus (avec ses clés de signature) ; relu dès qu'un réglage change. */
export function useSsoClient(options: SsoClientOptions): Promise<oidc.Configuration> {
  const key = createHash('sha256').update(JSON.stringify([options.issuer, options.clientId, options.clientSecret, options.allowInsecure])).digest('hex')
  if (cached?.key !== key || Date.now() - cached.at > CLIENT_CACHE_MS) {
    const client = discoverSsoClient(options)
    cached = { key, at: Date.now(), client }
    client.catch(() => {
      if (cached?.client === client) cached = undefined
    })
  }
  return cached.client
}

/** Oublie le fournisseur découvert : clés de signature renouvelées, réglages changés. */
export function forgetSsoClient(): void {
  cached = undefined
}

// ─── Demande de connexion ────────────────────────────────────────────────────

export interface SsoAuthorization {
  url: string
  state: string
  nonce: string
  codeVerifier: string
}

export interface SsoAuthorizationInput {
  redirectUri: string
  settings: Pick<SsoSettings, 'issuer' | 'scopes' | 'reauth'>
  purpose: SsoPurpose
  /** Connexion avec un autre compte que celui déjà ouvert chez le fournisseur. */
  switchAccount?: boolean
}

/** Paramètres d'une nouvelle saisie, selon ce que sait faire le fournisseur (SO13, SO14). */
function reauthParameters(issuer: string, mode: SsoReauthMode): Record<string, string> {
  if (mode === 'login') return { prompt: 'login', max_age: '0' }
  // Google : seule façon documentée d'obtenir un geste de l'utilisateur.
  return isGoogleIssuer(issuer) ? { prompt: 'select_account' } : {}
}

/**
 * « Utiliser un autre compte » : la page de choix du compte si le fournisseur en a une (Microsoft et Google la documentent
 * sans l'annoncer), sinon une nouvelle saisie. Keycloak, par exemple, ignore `select_account` sans le dire et
 * reconnecterait la même personne.
 */
function switchParameters(client: oidc.Configuration, issuer: string): Record<string, string> {
  const announced = client.serverMetadata().prompt_values_supported
  const chooser = isGoogleIssuer(issuer) || isMicrosoftIssuer(issuer) || (Array.isArray(announced) && announced.includes('select_account'))
  return { prompt: chooser ? 'select_account' : 'login' }
}

export async function buildSsoAuthorization(client: oidc.Configuration, input: SsoAuthorizationInput): Promise<SsoAuthorization> {
  const state = oidc.randomState()
  const nonce = oidc.randomNonce()
  const codeVerifier = oidc.randomPKCECodeVerifier()
  const url = oidc.buildAuthorizationUrl(client, {
    redirect_uri: input.redirectUri,
    scope: ['openid', 'email', 'profile', ...input.settings.scopes].join(' '),
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
    ...(input.purpose === 'confirm' ? reauthParameters(input.settings.issuer, input.settings.reauth) : {}),
    ...(input.purpose === 'login' && input.switchAccount ? switchParameters(client, input.settings.issuer) : {}),
  })
  return { url: url.href, state, nonce, codeVerifier }
}

/**
 * Échange le code contre un jeton d'identité, le vérifie (signature, émetteur, destinataire, dates, `nonce`) et rend ses
 * revendications, complétées par `userinfo` si l'adresse ou les groupes manquent. `callback` : adresse de retour des
 * réglages avec les paramètres reçus, jamais l'adresse de la requête (en-tête `Host`).
 */
export async function exchangeSsoCode(
  client: oidc.Configuration,
  callback: URL,
  checks: { state: string, nonce: string, codeVerifier: string },
  settings: Pick<SsoSettings, 'groupsClaim' | 'roleMode' | 'createGroups'>,
): Promise<SsoClaims> {
  let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>
  try {
    tokens = await oidc.authorizationCodeGrant(client, callback, {
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      pkceCodeVerifier: checks.codeVerifier,
      idTokenExpected: true,
    })
  }
  catch (error) {
    const failure = providerError(error, 'token')
    // Clé de signature inconnue : le prochain essai relira les clés du fournisseur au lieu d'attendre.
    if (failure.reason === 'token_rejected') forgetSsoClient()
    throw failure
  }
  const claims = tokens.claims() as SsoClaims | undefined
  if (!claims || typeof claims.sub !== 'string' || !claims.sub) throw new SsoProviderError('token_rejected', 'MISSING_CLAIMS')
  if (!missingClaims(claims, settings) || !client.serverMetadata().userinfo_endpoint) return claims
  try {
    // `sub` attendu : la réponse d'un autre compte est refusée.
    return mergeClaims(claims, await oidc.fetchUserInfo(client, tokens.access_token, claims.sub), settings.groupsClaim)
  }
  catch (error) {
    throw providerError(error, 'userinfo')
  }
}
