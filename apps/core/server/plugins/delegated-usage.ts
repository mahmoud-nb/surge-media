import { purgeDelegatedUsage } from '../lib/access/delegated'
import { isWorkerRole } from '../lib/video-processing/settings'
import { log } from '../lib/log'

/**
 * Purge périodique des compteurs d'envois des jetons délégués expirés (DelegatedTokenUsage) :
 * une fois par heure, et une minute après le démarrage. Un échec est seulement journalisé.
 */
const INTERVAL_MS = 60 * 60_000

export default defineNitroPlugin((nitroApp) => {
  // Processus de travail (phase D3) : purge faite par le serveur web.
  if (isWorkerRole()) return
  const purge = () => {
    purgeDelegatedUsage().catch((error: unknown) => log.error('delegated_token.purge.failed', {}, error))
  }
  const first = setTimeout(purge, 60_000)
  const timer = setInterval(purge, INTERVAL_MS)
  first.unref()
  timer.unref()
  nitroApp.hooks.hook('close', () => {
    clearTimeout(first)
    clearInterval(timer)
  })
})
