import { startWebhookDispatcher } from '../lib/webhooks/dispatcher'
import { useWebhookSettings } from '../lib/webhooks/settings'

/**
 * Livraison des webhooks (.claude/architecture-webhooks.md § 7.1) : boucle démarrée dans ce processus quand les
 * webhooks sont actifs (pas en démo, `NUXT_WEBHOOKS_ENABLED` différent de `off`) et que `NUXT_WEBHOOKS_DISPATCH` ne
 * vaut pas `off`. Elle reprend les baux échus et purge l'historique au-delà de la rétention. Arrêtée à la fermeture
 * (les envois en cours ont 5 s pour finir ; sinon leur bail expire et la livraison est reprise). Nommé « 0. » pour
 * passer avant `database.ts` : les crochets `close` s'exécutent dans l'ordre d'enregistrement, et l'arrêt écrit encore
 * en base avant la déconnexion de Prisma.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return
  const settings = useWebhookSettings()
  if (!settings.enabled || !settings.dispatch) return
  const dispatcher = startWebhookDispatcher()
  nitroApp.hooks.hook('close', () => dispatcher.stop())
})
