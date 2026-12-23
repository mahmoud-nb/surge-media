import { type OperationsAlertCode, type OpsAlertData, opsAlertKey, opsAlertParams } from '#shared/utils/ops-alerts'

/**
 * Textes d'une alerte d'exploitation (tableau de bord, Réglages › Supervision) : titre, mesures et conseil, les mêmes que
 * dans l'e-mail (server/lib/mail/ops-alert.ts).
 */
export function useOpsAlerts() {
  const { t, locale } = useI18n()
  const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }))
  const when = (date: string | Date) => dateFormat.value.format(new Date(date))

  function alertText(alert: { code: OperationsAlertCode, data: OpsAlertData }) {
    const key = opsAlertKey(alert.code)
    const params = opsAlertParams(alert.code, alert.data, {
      locale: locale.value,
      label: (name, values = {}) => t(`opsAlerts.${name}`, values),
      date: when,
    })
    return { title: t(`opsAlerts.codes.${key}.title`), text: t(`opsAlerts.codes.${key}.text`, params), advice: t(`opsAlerts.codes.${key}.advice`) }
  }

  return { alertText, when }
}
