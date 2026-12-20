/** Images publiques du projet de test (6 premières). */
export default defineEventHandler(async () => (await useSurge().media.list({ kind: 'image', limit: 6 })).items)
