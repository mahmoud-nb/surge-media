/**
 * Lectures bornées dans le temps : une base ou un stockage qui accepte la connexion sans répondre, ou un pilote qui
 * attend une connexion libre, ne doit bloquer ni `/api/health`, ni `/metrics`, ni les alertes d'exploitation.
 */

/** Résultat de `work`, ou une erreur passé `timeoutMs`. La lecture abandonnée finit seule ; son échec est ignoré. */
export async function withDeadline<T>(work: () => T | Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      (async () => work())(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer after ${timeoutMs} ms`)), timeoutMs)
      }),
    ])
  }
  finally {
    clearTimeout(timer)
  }
}

/** Réussite d'une sonde ; une réponse trop tardive est un échec. */
export async function probe(check: () => unknown, timeoutMs: number): Promise<boolean> {
  try {
    await withDeadline(check, timeoutMs)
    return true
  }
  catch {
    return false
  }
}
