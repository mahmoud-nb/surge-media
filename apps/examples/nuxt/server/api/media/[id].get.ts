/** Un média du projet de test. */
export default defineEventHandler(async event => useSurge().media.get(getRouterParam(event, 'id')!))
