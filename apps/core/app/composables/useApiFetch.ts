// Signature d'exécution de useFetch : Nuxt ajoute la clé automatique en dernier argument.
const useFetchWithKey = useFetch as unknown as (url: unknown, options: object, ...autoKey: string[]) => unknown

/**
 * useFetch() branché sur `$api` (gestion des sessions expirées), avec la même signature :
 * le type de la réponse reste déduit de la route Nitro.
 * Déclaré dans `optimization.keyedComposables` (nuxt.config.ts) : Nuxt ajoute la clé de
 * cache automatique (propre à chaque appel) juste après les arguments donnés, transmise à useFetch.
 * Sans options, elle arrive donc en deuxième position : comme useFetch, une chaîne à cette place
 * est la clé. Sans ce cas, deux pages lisant la même URL partageaient leurs données (la fiche d'un
 * webhook affichait, après une modification, les données chargées par la page de modification).
 */
export const useApiFetch = ((url: unknown, options: object | string = {}, ...autoKey: string[]) => {
  const [opts, keys] = typeof options === 'string' ? [{}, [options]] : [options, autoKey]
  return useFetchWithKey(url, { ...opts, $fetch: useNuxtApp().$api }, ...keys)
}) as typeof useFetch
