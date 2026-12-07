import { readFileSync } from 'node:fs'

/**
 * Texte d'un fichier, ou undefined s'il n'existe pas. Lu directement, sans contrôle d'existence préalable : aucun
 * intervalle entre un `existsSync` et la lecture ou l'écriture qui suit (CodeQL `js/file-system-race`).
 */
export function readTextIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
