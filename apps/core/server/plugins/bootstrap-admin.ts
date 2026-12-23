import { isWorkerRole } from '../lib/video-processing/settings'
import { log } from '../lib/log'

/**
 * Rappels au démarrage sur le compte d'amorçage (voir authenticateBootstrapAdmin). Pas dans un processus
 * de travail (phase D3) : il ne sert pas l'administration, le serveur web le signale déjà.
 */
export default defineNitroPlugin(async () => {
  if (isWorkerRole()) return
  const { bootstrapAdmin } = useRuntimeConfig()
  const credentialsSet = Boolean(bootstrapAdmin.email || bootstrapAdmin.password)

  try {
    const users = await (await usePrisma()).user.count()
    if (users === 0 && !(bootstrapAdmin.email && bootstrapAdmin.password)) {
      log.warn('account.none')
    }
    else if (users > 0 && credentialsSet) {
      log.warn('account.bootstrap.leftover')
    }
  }
  catch {
    // Base indisponible ou non configurée : signalé par GET /api/health.
  }
})
