import type { SsoSettings, SsoSettingsInput } from '#shared/schemas/sso'

/** Formulaire des réglages du SSO : listes saisies en texte, une valeur par ligne. */
export interface SsoForm {
  name: string
  issuer: string
  clientId: string
  /** Vide : secret enregistré inchangé. */
  clientSecret: string
  /** AAAA-MM-JJ, ou vide. */
  secretExpiresAt: string
  scopes: string
  domains: string
  trustEmails: boolean
  autoCreate: boolean
  groupsClaim: string
  createGroups: string
  roleMode: SsoSettings['roleMode']
  roleMapping: { value: string, role: Role | '' }[]
  reauth: SsoSettings['reauth']
  passwordLogin: SsoSettings['passwordLogin']
}

/** Réglages enregistrés → formulaire ; sans réglages, les valeurs de départ les plus prudentes. */
export function ssoFormFrom(settings: SsoSettings | null): SsoForm {
  return {
    name: settings?.name ?? '',
    issuer: settings?.issuer ?? '',
    clientId: settings?.clientId ?? '',
    clientSecret: '',
    secretExpiresAt: settings?.secretExpiresAt ?? '',
    scopes: settings?.scopes.join(' ') ?? '',
    domains: settings?.domains.join('\n') ?? '',
    trustEmails: settings?.trustEmails ?? false,
    autoCreate: settings?.autoCreate ?? false,
    groupsClaim: settings?.groupsClaim ?? '',
    createGroups: settings?.createGroups.join('\n') ?? '',
    roleMode: settings?.roleMode ?? 'manual',
    roleMapping: settings?.roleMapping.map(row => ({ ...row })) ?? [],
    reauth: settings?.reauth ?? 'login',
    passwordLogin: settings?.passwordLogin ?? 'all',
  }
}

const parts = (text: string, separator: RegExp) => text.split(separator).map(part => part.trim()).filter(Boolean)

/**
 * Formulaire → corps de PUT /api/admin/sso. Domaines et portées : espaces, virgules ou lignes. Groupes : une ligne
 * chacun, un nom de groupe peut contenir une virgule ou un espace. Correspondance sans valeur : ignorée.
 */
export function ssoInputFrom(form: SsoForm, enabled: boolean): SsoSettingsInput {
  const { clientSecret, ...fields } = form
  return {
    ...fields,
    enabled,
    secretExpiresAt: form.secretExpiresAt || null,
    scopes: parts(form.scopes, /[\s,;]+/),
    domains: parts(form.domains, /[\s,;]+/),
    createGroups: parts(form.createGroups, /\r?\n/),
    roleMapping: form.roleMapping.filter(row => row.value.trim()).map(row => ({ value: row.value, role: row.role as Role })),
    ...(clientSecret.trim() ? { clientSecret } : {}),
  }
}
