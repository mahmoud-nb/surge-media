import { stopTracing } from '../lib/tracing'

/**
 * Dernier envoi des traces à l'arrêt, 5 s au plus. Nommé pour passer après les autres crochets `close`, exécutés dans
 * l'ordre d'enregistrement : les tâches vidéo et les livraisons en cours terminent d'abord leur propre trace.
 */
const STOP_TIMEOUT_MS = 5_000

export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return
  nitroApp.hooks.hook('close', () => stopTracing(STOP_TIMEOUT_MS))
})
