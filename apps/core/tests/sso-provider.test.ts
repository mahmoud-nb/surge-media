import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSsoAuthorization, discoverSsoClient, exchangeSsoCode, forgetSsoClient, type SsoClientOptions, SsoProviderError, useSsoClient } from '../server/lib/sso/provider'
import { createSsoFetch, SsoAddressError, ssoAddressAllowed } from '../server/lib/sso/http'
import { type AuthorizeOptions, CLIENT_ID, CLIENT_SECRET, FakeIdentityProvider, type IdentityProviderDefect } from './fixtures/identity-provider'

/**
 * Dialogue OpenID Connect avec un faux fournisseur (.claude/architecture-sso.md § 5 et § 12). Le contrôle de la signature
 * est le point à ne jamais perdre : openid-client ne le fait pas par défaut.
 */

let provider: FakeIdentityProvider
beforeAll(async () => {
  provider = await new FakeIdentityProvider().listen()
})
afterAll(() => provider.close())
beforeEach(() => {
  provider.discovery = {}
  provider.hits = {}
  forgetSsoClient()
})

const REDIRECT_URI = 'http://localhost:3000/api/auth/sso/callback'
const settings = { scopes: [] as string[], reauth: 'login' as const, groupsClaim: '', roleMode: 'manual' as const, createGroups: [] as string[] }
const options = (change: Partial<SsoClientOptions> = {}): SsoClientOptions => ({ issuer: provider.issuer, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, allowInsecure: true, ...change })

async function signIn(authorize: AuthorizeOptions = {}, change: { settings?: Partial<typeof settings> & object, client?: Partial<SsoClientOptions>, callback?: (url: URL) => void } = {}) {
  const client = await useSsoClient(options(change.client))
  const { url, ...checks } = await buildSsoAuthorization(client, { redirectUri: REDIRECT_URI, settings: { ...settings, issuer: provider.issuer }, purpose: 'login' })
  const callback = provider.authorize(url, authorize)
  change.callback?.(callback)
  return exchangeSsoCode(client, callback, checks, { ...settings, ...change.settings })
}

const failure = (promise: Promise<unknown>) => promise.then(() => 'accepted', (error: SsoProviderError) => error.reason)

describe('jeton d\'identité', () => {
  it('connexion normale : revendications du jeton signé', async () => {
    await expect(signIn({ claims: { sub: 'u-1', email: 'jane@example.com' } })).resolves.toMatchObject({ iss: provider.issuer, sub: 'u-1', email: 'jane@example.com' })
    expect(provider.hits['/jwks']).toBe(1)
  })

  it.each<IdentityProviderDefect>(['signature', 'tampered', 'alg-none', 'hs256', 'issuer', 'audience', 'nonce', 'expired', 'not-yet', 'no-id-token'])('refusé : %s', async (defect) => {
    expect(await failure(signIn({ claims: { sub: 'u-1', email: 'jane@example.com' }, defect }))).toBe('token_rejected')
  })

  it('horloge du fournisseur en avance de 20 s : accepté', async () => {
    await expect(signIn({ claims: { sub: 'u-1', email: 'j@example.com' }, defect: 'late-clock' })).resolves.toMatchObject({ sub: 'u-1' })
  })

  it('clé de signature remplacée : refusé une fois, clés relues à l\'essai suivant', async () => {
    await signIn({ claims: { email: 'j@example.com' } })
    provider.rotate()
    expect(await failure(signIn({ claims: { email: 'j@example.com' } }))).toBe('token_rejected')
    await expect(signIn({ claims: { email: 'j@example.com' } })).resolves.toMatchObject({ sub: 'subject-1' })
  })

  it('erreurs sans donnée personnelle ni texte du fournisseur', async () => {
    const error = await signIn({ claims: { sub: 'secret-subject', email: 'jane@example.com' }, defect: 'audience' }).catch((caught: SsoProviderError) => caught) as SsoProviderError
    expect(error).toBeInstanceOf(SsoProviderError)
    expect(JSON.stringify([error.message, error.detail, error.cause])).not.toMatch(/jane|secret-subject|another-client/)
  })
})

describe('réponse du fournisseur', () => {
  it('code réutilisé, mauvais client, annulation, autre erreur', async () => {
    const client = await useSsoClient(options())
    const { url, ...checks } = await buildSsoAuthorization(client, { redirectUri: REDIRECT_URI, settings: { ...settings, issuer: provider.issuer }, purpose: 'login' })
    const callback = provider.authorize(url, { claims: { email: 'j@example.com' } })
    await exchangeSsoCode(client, callback, checks, settings)
    expect(await failure(exchangeSsoCode(client, callback, checks, settings))).toBe('code_refused')
    expect(await failure(signIn({}, { client: { clientSecret: 'wrong' } }))).toBe('client_refused')
    expect(await failure(signIn({ error: 'access_denied' }))).toBe('access_denied')
    const other = await signIn({ error: 'server_error' }).catch((error: SsoProviderError) => error) as SsoProviderError
    expect([other.reason, other.detail]).toEqual(['authorization_error', 'server_error'])
    const text = await signIn({ error: '<script>alert(1)</script>' }).catch((error: SsoProviderError) => error) as SsoProviderError
    expect([text.reason, text.detail]).toEqual(['authorization_error', null])
  })

  it('émetteur de la réponse faux ou absent (mélange de fournisseurs, RFC 9207)', async () => {
    expect(await failure(signIn({}, { callback: url => url.searchParams.set('iss', 'https://evil.example') }))).toBe('token_rejected')
    expect(await failure(signIn({}, { callback: url => url.searchParams.delete('iss') }))).toBe('token_rejected')
  })

  it('userinfo : appelé seulement s\'il manque l\'adresse ou les groupes, même identifiant exigé', async () => {
    await signIn({ claims: { email: 'j@example.com' } })
    expect(provider.hits['/userinfo']).toBeUndefined()
    await expect(signIn({ userInfo: { email: 'j@example.com', email_verified: true, auth_time: 1, hd: 'example.com' } })).resolves.toMatchObject({ email: 'j@example.com', email_verified: true })
    const claims = await signIn({ claims: { email: 'signed@example.com' }, userInfo: { email: 'other@example.com', email_verified: true, groups: ['admins'], auth_time: 1, hd: 'evil.example' } }, { settings: { groupsClaim: 'groups', createGroups: ['admins'] } })
    // Le jeton signé l'emporte ; la certification ne passe pas d'une adresse à l'autre ; ni date ni organisation d'ici.
    expect(claims).toMatchObject({ email: 'signed@example.com', groups: ['admins'] })
    expect([claims.email_verified, claims.auth_time, claims.hd]).toEqual([undefined, undefined, undefined])
    expect(await failure(signIn({ userInfo: { email: 'j@example.com' }, defect: 'userinfo-subject' }))).toBe('userinfo_failed')
  })
})

describe('demande de connexion', () => {
  const authorization = async (purpose: 'login' | 'confirm', change: object = {}, switchAccount = false) =>
    new URL((await buildSsoAuthorization(await useSsoClient(options()), { redirectUri: REDIRECT_URI, purpose, switchAccount, settings: { ...settings, issuer: provider.issuer, ...change } })).url).searchParams

  it('PKCE, state et nonce, sans portée d\'accès permanent', async () => {
    const query = await authorization('login', { scopes: ['groups'] })
    expect(query.get('scope')).toBe('openid email profile groups')
    expect(query.get('code_challenge_method')).toBe('S256')
    expect(query.get('redirect_uri')).toBe(REDIRECT_URI)
    for (const name of ['state', 'nonce', 'code_challenge']) expect(query.get(name)?.length).toBeGreaterThanOrEqual(43)
    expect(query.has('prompt') || query.has('max_age')).toBe(false)
  })

  it('confirmation : nouvelle saisie exigée, ou simple passage selon le réglage', async () => {
    const strict = await authorization('confirm')
    expect([strict.get('prompt'), strict.get('max_age')]).toEqual(['login', '0'])
    expect((await authorization('confirm', { reauth: 'round_trip' })).has('prompt')).toBe(false)
    expect((await authorization('confirm', { reauth: 'round_trip', issuer: 'https://accounts.google.com' })).get('prompt')).toBe('select_account')
  })

  it('autre compte : page de choix si le fournisseur en a une, sinon nouvelle saisie ; connexion seulement', async () => {
    // Keycloak n'annonce pas `select_account`, l'ignore et reconnecterait la même personne.
    provider.discovery = { prompt_values_supported: ['none', 'login', 'consent'] }
    expect((await authorization('login', {}, true)).get('prompt')).toBe('login')
    for (const issuer of ['https://accounts.google.com', 'https://login.microsoftonline.com/0a1b/v2.0']) {
      expect((await authorization('login', { issuer }, true)).get('prompt')).toBe('select_account')
    }
    expect((await authorization('confirm', { reauth: 'round_trip' }, true)).has('prompt')).toBe(false)

    forgetSsoClient()
    provider.discovery = { prompt_values_supported: ['login', 'select_account'] }
    expect((await authorization('login', {}, true)).get('prompt')).toBe('select_account')
    forgetSsoClient()
    provider.discovery = {}
    expect((await authorization('login', {}, true)).get('prompt')).toBe('login')
  })
})

describe('découverte', () => {
  it('gardée en mémoire, relue quand un réglage change', async () => {
    await useSsoClient(options())
    await useSsoClient(options())
    expect(provider.hits['/.well-known/openid-configuration']).toBe(1)
    await useSsoClient(options({ clientId: 'other' }))
    expect(provider.hits['/.well-known/openid-configuration']).toBe(2)
  })

  it('autre émetteur, adresse incomplète, fournisseur absent', async () => {
    provider.discovery = { issuer: 'https://evil.example' }
    expect(await failure(discoverSsoClient(options()))).toBe('discovery_invalid')
    provider.discovery = { jwks_uri: undefined }
    expect(await failure(discoverSsoClient(options()))).toBe('discovery_invalid')
    provider.discovery = {}
    expect(await failure(discoverSsoClient(options({ issuer: `${provider.issuer}/unknown` })))).toBe('discovery_invalid')
    expect(await failure(discoverSsoClient(options({ issuer: 'http://127.0.0.1:1' })))).toBe('unreachable')
  })

  it('http:// refusé hors d\'un essai local', async () => {
    expect(await failure(discoverSsoClient(options({ allowInsecure: false })))).not.toBe('accepted')
    expect(provider.hits['/.well-known/openid-configuration']).toBeUndefined()
  })

  it.each(['javascript:alert(1)', 'http://idp.example/auth', 'data:text/html,x', '/auth'])('page de connexion refusée : %s', async (address) => {
    provider.discovery = { authorization_endpoint: address }
    expect(await failure(discoverSsoClient(options()))).toBe('discovery_invalid')
  })
})

describe('adresses jointes', () => {
  it('réseau privé permis, liens locaux et métadonnées des clouds refusés', () => {
    for (const address of ['10.0.0.5', '192.168.1.10', '172.16.0.1', '127.0.0.1', '::1', 'fd12::1', '203.0.113.7']) expect(ssoAddressAllowed(address, false), address).toBe(true)
    for (const address of ['169.254.169.254', '::ffff:169.254.169.254', 'fe80::1', '0.0.0.0', '::', '224.0.0.1', '255.255.255.255', 'fd00:ec2::254', '100.100.100.200', 'not-an-ip']) expect(ssoAddressAllowed(address, false), address).toBe(false)
  })

  it('en http://, seulement cet ordinateur', () => {
    expect(ssoAddressAllowed('127.0.0.1', true)).toBe(true)
    expect(ssoAddressAllowed('10.0.0.5', true)).toBe(false)
  })

  it('contrôle après la résolution du nom', async () => {
    const lookup = vi.fn((_host: string, done: (error: null, addresses: { address: string, family: number }[]) => void) => done(null, [{ address: '169.254.169.254', family: 4 }]))
    const get = createSsoFetch(lookup)
    await expect(get('https://idp.example/x', { method: 'GET', headers: {}, body: undefined, redirect: 'manual' })).rejects.toBeInstanceOf(SsoAddressError)
    await expect(get('https://169.254.169.254/x', { method: 'GET', headers: {}, body: undefined, redirect: 'manual' })).rejects.toBeInstanceOf(SsoAddressError)
    expect(lookup).toHaveBeenCalledOnce()
  })
})
