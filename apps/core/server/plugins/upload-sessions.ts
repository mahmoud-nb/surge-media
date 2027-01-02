import { purgeUploads } from '../lib/uploads/sessions'
import { isWorkerRole } from '../lib/video-processing/settings'
import { log } from '../lib/log'

/**
 * Purge des envois reprenables expirés (24 h sans donnée, ou 24 h après leur fin) et de leurs morceaux : une fois par
 * heure, et une minute et demie après le démarrage. Un échec est seulement journalisé : la purge suivante repasse.
 */
const INTERVAL_MS = 60 * 60_000
const FIRST_MS = 90_000

export default defineNitroPlugin((nitroApp) => {
  // Processus de travail (phase D3) : purge faite par le serveur web.
  if (isWorkerRole()) return
  const purge = () => {
    purgeUploads()
      .then((count) => {
        if (count > 0) log.info('upload.session.purged', { count })
      })
      .catch((error: unknown) => log.error('upload.session.purge_failed', {}, error))
  }
  const first = setTimeout(purge, FIRST_MS)
  const timer = setInterval(purge, INTERVAL_MS)
  first.unref()
  timer.unref()
  nitroApp.hooks.hook('close', () => {
    clearTimeout(first)
    clearInterval(timer)
  })
})
