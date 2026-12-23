import { alertChannels, readSubscribers } from '../../../lib/alerts/channels'
import { useOpsWebhook } from '../../../lib/alerts/settings'
import { readOperationsAlerts } from '../../../lib/alerts/store'
import { logSettings } from '../../../lib/log'
import { mailEnabled } from '../../../lib/mail/transport'
import { metricsToken } from '../../../lib/metrics/registry'
import { tracingStatus } from '../../../lib/tracing'

/** Alertes résolues affichées. */
const RESOLVED_SHOWN = 10

/**
 * GET /api/admin/settings/monitoring — Réglages › Supervision (`settings:manage`), lecture seule : alertes d'exploitation
 * (ouvertes, dernières résolues, qui est prévenu), journaux, mesures de `/metrics` et traces de ce processus. L'adresse
 * des traces est rendue sans identifiants ni paramètres, celle du webhook réduite à son origine ; aucune des deux en mode
 * démo. Les en-têtes et le secret ne le sont jamais.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  const { format, level, requests } = logSettings()
  const tracing = tracingStatus()
  const prisma = await usePrisma()
  const [alerts, subscribers] = await Promise.all([readOperationsAlerts(prisma, RESOLVED_SHOWN), readSubscribers(prisma)])
  const { origin, disabledBy } = useOpsWebhook()
  return {
    alerts: {
      ...alerts,
      mail: { enabled: mailEnabled(event), subscribers: subscribers.length },
      webhook: { origin, disabledBy },
      /** Au moins un canal prévient quelqu'un. */
      notified: Object.values(alertChannels(subscribers)).some(Boolean),
    },
    logs: { format, level, requests },
    metrics: { enabled: metricsToken() !== '' },
    tracing: useDemo().enabled ? { ...tracing, endpoint: null } : tracing,
  }
})
