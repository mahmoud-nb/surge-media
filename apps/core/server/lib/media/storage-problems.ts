import { createLruCache } from '../cache/lru'

/** Un même fichier est signalé au plus une fois par heure : une page très vue ne remplit pas le journal. */
const REPORT_INTERVAL_MS = 3_600_000
const reported = createLruCache<true>({ max: 1000, ttlMs: REPORT_INTERVAL_MS })

/**
 * Journalise un fichier que la base connaît mais que le stockage ne donne pas entier (absent, tronqué, lecture
 * interrompue). La clé est celle du stockage : jamais rendue au client, elle dit à l'exploitant quoi restaurer.
 */
export function reportStorageProblem(key: string, problem: string): void {
  if (reported.get(key)) return
  reported.set(key, true)
  console.error(`[surge-media] Diffusion : ${problem} : ${key}`)
}
