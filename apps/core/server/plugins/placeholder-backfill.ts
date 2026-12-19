import { backfillPlaceholders, countMissingPlaceholders } from '../lib/media/placeholder-backfill'
import { isWorkerRole } from '../lib/video-processing/settings'

/**
 * Au démarrage, calcule en tâche de fond les aperçus de chargement (ThumbHash et couleur) des médias qui n'en
 * ont pas pour leur version courante (.claude/architecture-integrations.md § 7.2) : médias envoyés avant la
 * fonction, ou dont l'aperçu n'a pas pu être calculé. Sans retarder le démarrage ni la diffusion (file des
 * traitements vide seulement) ; sans effet si tout est à jour.
 */
export default defineNitroPlugin(() => {
  // Processus de travail (phase D3) : tâche du serveur web, comme la reprise de la recherche.
  if (isWorkerRole()) return
  void (async () => {
    const missing = await countMissingPlaceholders()
    if (missing === 0) return
    console.info(`[surge-media] Aperçus de chargement : ${missing} média(s) à reprendre en tâche de fond.`)
    const { done, failed } = await backfillPlaceholders()
    console.info(`[surge-media] Aperçus de chargement : ${done} calculé(s)${failed ? `, ${failed} en échec (repris au prochain démarrage)` : ''}.`)
  })().catch(error => console.error('[surge-media] Reprise des aperçus de chargement impossible :', error))
})
