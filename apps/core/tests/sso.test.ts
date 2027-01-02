import { describe, expect, it } from 'vitest'
import { type SsoSettings, ssoSettingsSchema, ssoStartQuerySchema } from '#shared/schemas/sso'
import { safeAdminRedirect } from '#shared/utils/redirect'
import {
  emailDomainAllowed, isGoogleIssuer, isLoopbackUrl, isSharedMicrosoftIssuer, normalizeSsoIssuer, SSO_ERROR_CODES, SSO_RESULT_CODES, ssoSecretDaysLeft,
} from '#shared/utils/sso'
import { userStatus } from '#shared/utils/users'
import { emergencyLoginMail } from '../server/lib/mail/emergency-login'
import { mappedRole, mergeClaims, missingClaims, profileDomainAllowed, readClaimValues, ssoProfile } from '../server/lib/sso/claims'
import { changedSsoFields, connectionChanged, displayClaims, openSsoSecret, sealSsoSecret } from '../server/lib/sso/settings'

/** Règles pures du SSO (.claude/architecture-sso.md) : adresses, réglages, revendications, secret. */

const TENANT = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0'
const settings: SsoSettings = {
  enabled: false, name: 'Example', issuer: 'https://idp.example.com', clientId: 'surge-media', secretExpiresAt: null, scopes: [], domains: ['example.com'], trustEmails: false,
  autoCreate: false, groupsClaim: '', createGroups: [], roleMode: 'manual', roleMapping: [], reauth: 'login', passwordLogin: 'all',
}

describe('adresse du fournisseur', () => {
  it.each([
    ['https://accounts.google.com', 'https://accounts.google.com'],
    [' https://idp.example.com/ ', 'https://idp.example.com/'],
    ['https://idp.example.com/realms/media', 'https://idp.example.com/realms/media'],
    ['https://idp.example.com/realms/media/.well-known/openid-configuration', 'https://idp.example.com/realms/media'],
    [TENANT, TENANT],
    ['http://localhost:8080/realms/media', 'http://localhost:8080/realms/media'],
  ])('%s', (input, expected) => expect(normalizeSsoIssuer(input)).toBe(expected))

  it.each(['http://idp.example.com', 'http://10.0.0.5', 'https://user:pass@idp.example.com', 'https://idp.example.com?x=1', 'https://idp.example.com#a', 'javascript:alert(1)', 'idp.example.com', ''])('refusée : %s', input => expect(normalizeSsoIssuer(input)).toBeNull())

  it('cet ordinateur : ni nom trompeur ni autre adresse', () => {
    for (const url of ['http://localhost:3000', 'http://app.localhost', 'http://127.0.0.1', 'http://[::1]:80']) expect(isLoopbackUrl(url), url).toBe(true)
    for (const url of ['http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'http://0.0.0.0', 'http://10.0.0.1', 'x']) expect(isLoopbackUrl(url), url).toBe(false)
  })

  it('Google, et adresses Microsoft ouvertes à toutes les organisations', () => {
    expect(isGoogleIssuer('https://accounts.google.com')).toBe(true)
    expect(isGoogleIssuer('https://accounts.google.com.evil.example')).toBe(false)
    for (const tenant of ['common', 'organizations', 'consumers', 'COMMON', '9188040d-6c67-4c5b-b112-36a304b66dad']) expect(isSharedMicrosoftIssuer(`https://login.microsoftonline.com/${tenant}/v2.0`), tenant).toBe(true)
    expect(isSharedMicrosoftIssuer(TENANT)).toBe(false)
  })
})

describe('réglages', () => {
  const messages = (change: object) => ssoSettingsSchema.safeParse({ ...settings, ...change }).error?.issues.map(issue => `${issue.path[0]}: ${issue.message}`) ?? []

  it('valides, valeurs nettoyées', () => {
    expect(ssoSettingsSchema.parse({ ...settings, domains: ['@Example.com', 'example.com'], scopes: ['openid', 'groups', 'groups'] })).toMatchObject({ domains: ['example.com'], scopes: ['groups'] })
  })

  it('règles entre champs', () => {
    expect(messages({ issuer: 'https://login.microsoftonline.com/common/v2.0' })).toEqual(['issuer: sso.validation.sharedTenant'])
    expect(messages({ issuer: 'https://accounts.google.com', domains: [] })).toEqual(['domains: sso.validation.googleDomain'])
    expect(messages({ autoCreate: true, domains: [] })).toEqual(['autoCreate: sso.validation.createCondition'])
    expect(messages({ autoCreate: true })).toEqual([])
    expect(messages({ createGroups: ['media'] })).toEqual(['groupsClaim: sso.validation.groupsClaim'])
    expect(messages({ roleMode: 'claim' })).toEqual(['groupsClaim: sso.validation.groupsClaim', 'roleMapping: sso.validation.roleMapping'])
  })

  it('aucun accès permanent demandé, domaines exacts', () => {
    expect(messages({ scopes: ['offline_access'] })).toEqual(['scopes: sso.validation.offline'])
    expect(messages({ scopes: ['a b'] })).toEqual(['scopes: sso.validation.scope'])
    for (const domain of ['example', '*.example.com', 'exa mple.com', '-x.com']) expect(messages({ domains: [domain] }), domain).toEqual(['domains: sso.validation.domain'])
    expect(emailDomainAllowed('jane@example.com', ['example.com'])).toBe(true)
    for (const email of ['jane@sub.example.com', 'jane@example.com.evil.example', 'jane@notexample.com', 'example.com']) expect(emailDomainAllowed(email, ['example.com']), email).toBe(false)
  })

  it('nouvel essai seulement si le dialogue change ; champs modifiés sans la valeur du secret', () => {
    expect(connectionChanged(null, settings)).toBe(true)
    expect(connectionChanged({ ...settings, scopes: ['a', 'b'] }, { ...settings, scopes: ['b', 'a'], name: 'Other' })).toBe(false)
    expect(connectionChanged(settings, { ...settings, clientId: 'other' })).toBe(true)
    expect(changedSsoFields(settings, { ...settings, name: 'Other', domains: [] }, true)).toEqual(['name', 'domains', 'clientSecret'])
    expect(changedSsoFields(settings, settings, false)).toEqual([])
  })

  it('départ d\'un parcours : seulement connexion ou confirmation', () => {
    expect(ssoStartQuerySchema.parse({ purpose: 'link', redirect: ['a'], trustDevice: 'maybe' })).toEqual({ purpose: 'login', redirect: undefined, trustDevice: false, switchAccount: false })
    expect(ssoStartQuerySchema.parse({ purpose: 'confirm', trustDevice: 'true' })).toMatchObject({ purpose: 'confirm', trustDevice: true, switchAccount: false })
  })

  it('jours avant la fin du secret', () => {
    const now = Date.parse('2026-12-26T18:00:00Z')
    expect(['2026-12-26', '2027-01-25', '2026-12-25'].map(date => ssoSecretDaysLeft(date, now))).toEqual([0, 30, -1])
    expect(ssoSecretDaysLeft(null, now)).toBeNull()
  })

  it('codes sans doublon', () => {
    for (const codes of [SSO_ERROR_CODES, SSO_RESULT_CODES]) expect(new Set(codes).size).toBe(codes.length)
  })
})

describe('revendications', () => {
  it('nom exact, puis chemin ; absence distincte d\'une liste vide', () => {
    const claims = { 'groups': ['a', 3, 'b', ''], 'one': 'x', 'realm_access': { roles: ['admin'] }, 'https://example.com/roles': ['editor'], 'empty': [], 'number': 3 }
    expect(readClaimValues(claims, 'groups')).toEqual(['a', 'b'])
    expect(readClaimValues(claims, 'one')).toEqual(['x'])
    expect(readClaimValues(claims, 'realm_access.roles')).toEqual(['admin'])
    expect(readClaimValues(claims, 'https://example.com/roles')).toEqual(['editor'])
    expect(readClaimValues(claims, 'empty')).toEqual([])
    for (const path of ['', 'missing', 'number', 'realm_access', 'realm_access.other', 'constructor', '__proto__', 'groups.length', 'realm_access.constructor.name']) expect(readClaimValues(claims, path), path).toBeNull()
  })

  it('rôle le plus élevé, comparaison exacte', () => {
    const mapping = [{ value: 'media-editors', role: 'EDITOR' as const }, { value: 'media-admins', role: 'ADMIN' as const }]
    expect(mappedRole(['media-editors', 'media-admins'], mapping)).toBe('ADMIN')
    expect(mappedRole(['media-editors'], mapping)).toBe('EDITOR')
    for (const groups of [['Media-Admins'], ['media-admins '], [], null]) expect(mappedRole(groups, mapping)).toBeNull()
  })

  it('userinfo complète sans jamais remplacer le jeton signé', () => {
    const merged = mergeClaims({ iss: 'https://idp', sub: '1', email: 'a@example.com' }, { iss: 'https://evil', sub: '1', email: 'b@evil.example', email_verified: true, name: 'Jane', auth_time: 5, hd: 'evil.example', groups: ['x'] }, 'groups')
    expect(merged).toEqual({ iss: 'https://idp', sub: '1', email: 'a@example.com', name: 'Jane', locale: undefined, preferred_username: undefined, groups: ['x'] })
    expect(missingClaims({ email: 'a@example.com' }, settings)).toBe(false)
    expect(missingClaims({}, settings)).toBe(true)
    // Entra ID, plus de 200 groupes : userinfo n'apporterait rien.
    expect(missingClaims({ email: 'a@example.com', _claim_names: { groups: 'src1' } }, { ...settings, groupsClaim: 'groups', createGroups: ['x'] })).toBe(false)
  })

  it('profil : adresse certifiée seulement par une vraie valeur', () => {
    const profile = (claims: object, change: Partial<SsoSettings> = {}) => ssoProfile({ iss: 'https://idp', sub: '1', ...claims }, { ...settings, ...change })
    expect(profile({ email: ' Jane@Example.com ', email_verified: true })).toMatchObject({ email: 'jane@example.com', emailTrusted: true })
    expect(profile({ email: 'j@example.com', email_verified: 'true' }).emailTrusted).toBe(true)
    for (const verified of [undefined, false, 'false', 1, 'yes', null]) expect(profile({ email: 'j@example.com', email_verified: verified }).emailTrusted, String(verified)).toBe(false)
    expect(profile({ email: 'j@example.com' }, { trustEmails: true }).emailTrusted).toBe(true)
    expect(profile({ email: ['j@example.com'], email_verified: true })).toMatchObject({ email: null, emailTrusted: false })
    // Identifiant de connexion : pris pour adresse chez Microsoft seulement.
    expect(profile({ preferred_username: 'j@example.com' }).email).toBeNull()
    expect(profile({ iss: TENANT, preferred_username: 'j@example.com' })).toMatchObject({ email: 'j@example.com', emailTrusted: false })
    expect(profile({ auth_time: 1_700_000_000, locale: 'en-US', name: ' Jane ' })).toMatchObject({ authTime: new Date(1_700_000_000_000), locale: 'en', name: 'Jane' })
    for (const time of ['1700000000', -1, Number.NaN, null]) expect(profile({ auth_time: time }).authTime).toBeNull()
  })

  it('Google : l\'organisation, jamais le domaine de l\'adresse', () => {
    const google = (claims: object) => ssoProfile({ iss: 'https://accounts.google.com', sub: '1', email: 'jane@example.com', email_verified: true, ...claims }, settings)
    expect(profileDomainAllowed(google({ hd: 'example.com' }), ['example.com'])).toBe(true)
    expect(profileDomainAllowed(google({}), ['example.com'])).toBe(false)
    expect(profileDomainAllowed(google({ hd: 'other.example' }), ['example.com'])).toBe(false)
  })

  it('essai : revendications raccourcies, sans les champs techniques', () => {
    expect(displayClaims({ sub: '1', nonce: 'n', at_hash: 'h', groups: ['a', 'b'], address: { city: 'Paris' }, long: 'x'.repeat(400), nothing: null }))
      .toEqual([{ name: 'sub', value: '1' }, { name: 'groups', value: 'a, b' }, { name: 'address', value: '{"city":"Paris"}' }, { name: 'long', value: `${'x'.repeat(299)}…` }])
  })
})

describe('secret, statut, redirection, e-mail', () => {
  it('secret client chiffré ; autre clé : illisible', () => {
    const key = Buffer.alloc(32, 1).toString('base64')
    const sealed = sealSsoSecret('client-secret', key)
    expect(sealed).not.toContain('client-secret')
    expect(openSsoSecret(sealed, key)).toBe('client-secret')
    expect(openSsoSecret(sealed, Buffer.alloc(32, 2).toString('base64'))).toBeNull()
    expect(openSsoSecret(sealed, '')).toBeNull()
  })

  it('compte relié sans mot de passe : actif, pas invité', () => {
    expect(userStatus({ isActive: true, hasPassword: false, hasIdentity: true })).toBe('active')
    expect(userStatus({ isActive: true, hasPassword: false, hasIdentity: false })).toBe('invited')
    expect(userStatus({ isActive: false, hasPassword: true, hasIdentity: true })).toBe('inactive')
  })

  it('retour après connexion : l\'administration seulement', () => {
    expect(safeAdminRedirect('/admin/media/1?tab=a#b')).toBe('/admin/media/1?tab=a#b')
    for (const target of ['https://evil.example', '//evil.example', '/admin//evil.example', '/admin/../api/auth/logout', '/admin/%2e%2e/api', '/administrator', '/admin\\..\\x', '/api', undefined, ['/admin']]) expect(safeAdminRedirect(target), String(target)).toBe('/admin')
  })

  it('e-mail d\'un compte de secours, dans les deux langues, sans texte non remplacé', () => {
    for (const locale of ['fr', 'en'] as const) {
      const mail = emergencyLoginMail({ locale, to: 'a@example.com', account: '<b>@example.com', date: new Date('2026-12-26T10:00:00Z'), site: 'https://media.example.com' })
      expect(mail.subject).toContain('<b>@example.com')
      expect(mail.text).not.toMatch(/\{\w+\}/)
      expect(mail.html).not.toMatch(/\{(?:app|account|date|site)\}|<b>/)
    }
  })
})
