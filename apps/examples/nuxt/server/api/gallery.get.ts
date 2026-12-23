/** Médias publics du projet de test, tous genres (24 premiers). */
export default defineEventHandler(async () => (await useSurge().media.list({ limit: 24 })).items)
