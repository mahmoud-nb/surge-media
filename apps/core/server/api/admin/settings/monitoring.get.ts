import { logSettings } from '../../../lib/log'
import { metricsToken } from '../../../lib/metrics/registry'
import { tracingStatus } from '../../../lib/tracing'

/**
 * GET /api/admin/settings/monitoring — Réglages › Supervision (`settings:manage`), lecture seule : journaux, mesures de
 * `/metrics` et traces de ce processus. L'adresse d'envoi des traces est rendue sans identifiants ni paramètres, et
 * pas du tout en mode démo ; les en-têtes (jeton du service) ne le sont jamais.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event, 'settings:manage')
  const { format, level, requests } = logSettings()
  const tracing = tracingStatus()
  return {
    logs: { format, level, requests },
    metrics: { enabled: metricsToken() !== '' },
    tracing: useDemo().enabled ? { ...tracing, endpoint: null } : tracing,
  }
})
