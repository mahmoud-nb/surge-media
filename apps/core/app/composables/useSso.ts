import { SSO_ERROR_CODES, SSO_RESULT_CODES, type SsoResultCode, type SsoUnavailableReason } from '#shared/utils/sso'

/** Canal entre la fenêtre de confirmation (/sso/done) et la page qui l'a ouverte. */
export const SSO_CHANNEL = 'surge-media:sso'

/**
 * Textes de la connexion par le fournisseur d'identité (`sso.*`) : fin d'un parcours (`?sso=<code>`), codes d'erreur de
 * l'API, raisons d'un empêchement. Seuls des codes connus sont traduits : rien de ce qu'envoie le fournisseur n'est
 * affiché. `name` : nom du fournisseur choisi par l'administrateur, ou une formule générale s'il est inconnu.
 */
export function useSso() {
  const { t } = useI18n()
  const { errorFallback } = useDemoErrors()
  const route = useRoute()
  const router = useRouter()

  /** Fin de parcours donnée par l'adresse, ou null si elle est absente ou inconnue. */
  function resultCode(): SsoResultCode | null {
    const code = route.query.sso
    return (SSO_RESULT_CODES as readonly unknown[]).includes(code) ? code as SsoResultCode : null
  }

  /** Retire `?sso=` de l'adresse : le message ne réapparaît pas en rechargeant la page. */
  async function clearResultCode(): Promise<void> {
    const { sso: _sso, ...query } = route.query
    await router.replace({ query, hash: route.hash })
  }

  function resultMessage(code: SsoResultCode, name?: string | null): string {
    return t(`sso.results.${code}`, { name: name || t('sso.provider') })
  }

  function unavailableMessage(reason: SsoUnavailableReason): string {
    return t(`sso.unavailable.${reason}`)
  }

  /** Message traduit d'une erreur de l'API : codes `SSO_*`, licence, démo, ou message général. */
  function ssoErrorMessage(error: unknown): string {
    const { code, details } = apiError(error)
    if (code === 'SSO_UNAVAILABLE' && details?.reason) return unavailableMessage(details.reason as SsoUnavailableReason)
    if (code === 'SSO_PROVIDER_UNREACHABLE' && details?.reason) return failureMessage(String(details.reason), details.detail as string | null)
    if (code === 'LICENSE_REQUIRED') return unavailableMessage('license')
    if ((SSO_ERROR_CODES as readonly string[]).includes(code ?? '')) return t(`sso.errors.${code}`)
    return errorFallback(error)
  }

  /** Échec chez le fournisseur (essai des réglages) : raison traduite, et code court pour l'exploitant. */
  function failureMessage(reason: string, detail?: string | null): string {
    return `${t(`sso.failures.${reason}`)}${detail ? ` (${detail})` : ''}`
  }

  return { resultCode, clearResultCode, resultMessage, unavailableMessage, ssoErrorMessage, failureMessage }
}
