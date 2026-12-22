import { ANALYTICS_OTHER_VALUE, COUNTRY_UNKNOWN, dayIso, monthIso, REFERRER_SPECIAL, type AnalyticsDimension } from '#shared/utils/analytics'

const REFERRER_KEYS = Object.fromEntries(Object.entries(REFERRER_SPECIAL).map(([key, value]) => [value, key])) as Record<string, string>
const TRANSLATED_DIMENSIONS: readonly AnalyticsDimension[] = ['target', 'client', 'robot', 'error']

/**
 * Mise en forme des statistiques : nombres, tailles, libellés des périodes (heures UTC affichées dans le fuseau des
 * statistiques ; jours et mois, dates calendaires, sans conversion) et valeurs des répartitions (cibles, familles de
 * clients, robots et codes de refus traduits ; nom des pays ; valeurs spéciales des sites d'affichage, enregistrées en français).
 */
export function useStatsFormat() {
  const { t, te, locale } = useI18n()

  const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
  const bytes = (value: number) => formatBytes(value, locale.value)

  function periodLabels(interval: 'hour' | 'day' | 'month', key: number, start: number | null, timeZone: string): { short: string, long: string } {
    if (interval === 'hour') {
      const date = new Date(start ?? 0)
      return {
        short: new Intl.DateTimeFormat(locale.value, { hour: 'numeric', timeZone }).format(date),
        long: new Intl.DateTimeFormat(locale.value, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone }).format(date),
      }
    }
    if (interval === 'day') {
      const date = new Date(`${dayIso(key)}T12:00:00Z`)
      return {
        short: new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date),
        long: new Intl.DateTimeFormat(locale.value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
      }
    }
    const date = new Date(`${monthIso(key)}-15T12:00:00Z`)
    return {
      short: new Intl.DateTimeFormat(locale.value, { month: 'short', timeZone: 'UTC' }).format(date),
      long: new Intl.DateTimeFormat(locale.value, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
    }
  }

  /** Nom d'un pays dans la langue active ; le code, s'il est inconnu du navigateur. */
  function countryName(code: string): string {
    try {
      return new Intl.DisplayNames(locale.value, { type: 'region' }).of(code) ?? code
    }
    catch {
      return code
    }
  }

  function dimensionValue(dimension: AnalyticsDimension, value: string): string {
    if (value === ANALYTICS_OTHER_VALUE) return t('stats.values.other')
    if (dimension === 'referrer' && REFERRER_KEYS[value]) return t(`stats.values.referrer.${REFERRER_KEYS[value]}`)
    if (TRANSLATED_DIMENSIONS.includes(dimension) && te(`stats.values.${dimension}.${value}`)) return t(`stats.values.${dimension}.${value}`)
    if (dimension === 'country') return value === COUNTRY_UNKNOWN ? t('stats.values.referrer.unknown') : countryName(value)
    if (dimension === 'format') return value.toUpperCase()
    return value
  }

  /** Temps regardé ou écouté, dans l'unité la plus lisible (« 38 s », « 4,5 min », « 1 234 h »). */
  function watchTime(seconds: number): string {
    const [unit, value] = seconds >= 3600 ? ['hour', seconds / 3600] : seconds >= 60 ? ['minute', seconds / 60] : ['second', seconds]
    return new Intl.NumberFormat(locale.value, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: unit !== 'second' && value < 10 ? 1 : 0 }).format(value)
  }

  return { number, bytes, periodLabels, dimensionValue, watchTime }
}
