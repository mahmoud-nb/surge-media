import { describe, expect, it } from 'vitest'
import { type SsoSettings, ssoSettingsSchema } from '#shared/schemas/sso'
import { SSO_ERROR_CODES, SSO_RESULT_CODES, SSO_UNAVAILABLE_REASONS } from '#shared/utils/sso'
import { ssoFormFrom, ssoInputFrom } from '../app/utils/sso-form'
import en from '../i18n/locales/en.json'
import fr from '../i18n/locales/fr.json'
import type { SsoRefusalReason } from '../server/lib/sso/accounts'
import type { SsoProviderReason } from '../server/lib/sso/provider'

/** Écrans du SSO : formulaire des réglages (texte ↔ listes), et textes de chaque code dans les deux langues. */

const SETTINGS: SsoSettings = {
  enabled: true, name: 'Keycloak', issuer: 'https://login.example.com/realms/media', clientId: 'surge-media', secretExpiresAt: '2027-06-30',
  scopes: ['groups', 'roles'], domains: ['example.com', 'example.fr'], trustEmails: true, autoCreate: true, groupsClaim: 'groups',
  createGroups: ['Équipe web, Paris', 'editors'], roleMode: 'claim', roleMapping: [{ value: 'editors', role: 'EDITOR' }], reauth: 'round_trip', passwordLogin: 'emergency',
}

describe('formulaire des réglages', () => {
  it('rend les réglages enregistrés à l\'identique, sans secret', () => {
    const input = ssoInputFrom(ssoFormFrom(SETTINGS), true)
    expect(input).toEqual(SETTINGS)
    expect(ssoSettingsSchema.parse(input)).toEqual(SETTINGS)
  })

  it('sans réglages : rien d\'ouvert par défaut', () => {
    expect(ssoFormFrom(null)).toMatchObject({ trustEmails: false, autoCreate: false, roleMode: 'manual', reauth: 'login', passwordLogin: 'all' })
  })

  it('lit les listes : domaines et portées séparés librement, un groupe par ligne', () => {
    const form = { ...ssoFormFrom(SETTINGS), domains: ' example.com, example.fr\n\nexample.org ', scopes: 'groups  roles', createGroups: 'Équipe web, Paris\r\n editors \n' }
    expect(ssoInputFrom(form, false)).toMatchObject({ domains: ['example.com', 'example.fr', 'example.org'], scopes: ['groups', 'roles'], createGroups: ['Équipe web, Paris', 'editors'] })
  })

  it('n\'envoie le secret que s\'il est saisi, et ignore une correspondance vide', () => {
    const form = ssoFormFrom(SETTINGS)
    expect(ssoInputFrom({ ...form, clientSecret: '  ' }, true)).not.toHaveProperty('clientSecret')
    expect(ssoInputFrom({ ...form, clientSecret: 'nouveau' }, true)).toHaveProperty('clientSecret', 'nouveau')
    expect(ssoInputFrom({ ...form, secretExpiresAt: '', roleMapping: [...form.roleMapping, { value: ' ', role: '' }] }, true)).toMatchObject({ secretExpiresAt: null, roleMapping: SETTINGS.roleMapping })
  })
})

describe('textes', () => {
  // Objets complets : une raison ajoutée au serveur sans son texte ne passe plus la vérification des types.
  const failures: Record<SsoProviderReason, true> = {
    unreachable: true, discovery_invalid: true, access_denied: true, authorization_error: true, client_refused: true, code_refused: true, token_rejected: true, userinfo_failed: true,
  }
  const refusals: Record<SsoRefusalReason, true> = {
    hosted_domain: true, domain: true, email_missing: true, email_unverified: true, account_inactive: true, admin_account: true, other_identity: true,
    no_account: true, create_group: true, groups_missing: true, groups_overage: true, role_unmatched: true,
  }

  it.each([['fr', fr], ['en', en]])('un texte par code (%s)', (_code, { sso }) => {
    expect(Object.keys(sso.results).sort()).toEqual([...SSO_RESULT_CODES].sort())
    expect(Object.keys(sso.unavailable).sort()).toEqual([...SSO_UNAVAILABLE_REASONS].sort())
    expect(Object.keys(sso.errors).sort()).toEqual([...SSO_ERROR_CODES].sort())
    expect(Object.keys(sso.failures).sort()).toEqual(Object.keys(failures).sort())
    expect(Object.keys(sso.refusals).sort()).toEqual(Object.keys(refusals).sort())
  })

  it.each([['fr', fr], ['en', en]])('chaque erreur du formulaire est traduite (%s)', (_code, { sso }) => {
    const broken = [
      { issuer: 'http://login.example.com' }, { issuer: 'https://login.microsoftonline.com/common/v2.0' }, { scopes: ['deux mots'] }, { scopes: ['offline_access'] }, { domains: ['www'] },
      { issuer: 'https://accounts.google.com', domains: [] }, { groupsClaim: '' }, { roleMapping: [] }, { roleMode: 'manual', domains: [], createGroups: [] },
    ]
    const keys = broken.flatMap(change => ssoSettingsSchema.safeParse({ ...SETTINGS, ...change }).error?.issues.map(issue => issue.message) ?? [])
    expect([...new Set(keys)].map(key => key.replace('sso.validation.', '')).sort()).toEqual(Object.keys(sso.validation).sort())
  })
})
