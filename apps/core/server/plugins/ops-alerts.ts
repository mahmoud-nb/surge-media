import { notifyExpiringCredentials } from '../lib/alerts/credentials'
import { startAlertMonitor } from '../lib/alerts/monitor'
import { useOpsWebhook } from '../lib/alerts/settings'
import { purgeResolvedAlerts } from '../lib/alerts/store'
import { log } from '../lib/log'
import { isWorkerRole } from '../lib/video-processing/settings'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

/**
 * Alertes d'exploitation (server/lib/alerts/monitor.ts) : conditions évaluées chaque minute, clés et jetons bientôt
 * échus et purge des alertes résolues chaque heure. Processus web seulement ; de plusieurs instances, une seule envoie.
 * Une évaluation en échec (base non migrée, par exemple) est écrite dans le journal une fois par heure au plus.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender || isWorkerRole()) return
  // Lu dès le démarrage : un secret absent ou invalide se voit dans le journal sans attendre la première alerte.
  useOpsWebhook()
  const monitor = startAlertMonitor()
  let lastError = 0
  const failed = (error: unknown) => {
    if (Date.now() - lastError < HOUR_MS) return
    lastError = Date.now()
    log.error('ops.alerts.failed', {}, error)
  }
  let nextHourly = 0
  const run = async () => {
    if (!await monitor.run() || Date.now() < nextHourly) return
    const prisma = await usePrisma()
    await notifyExpiringCredentials(prisma)
    await purgeResolvedAlerts(prisma, new Date())
    nextHourly = Date.now() + HOUR_MS
  }
  const timer = setInterval(() => void run().catch(failed), MINUTE_MS)
  timer.unref()
  nitroApp.hooks.hook('close', () => clearInterval(timer))
})
