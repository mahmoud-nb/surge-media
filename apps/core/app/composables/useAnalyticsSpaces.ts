/**
 * Statistiques de diffusion (GET /api/admin/stats/spaces) : activation (NUXT_ANALYTICS_ENABLED), fuseau et espaces
 * lisibles par le compte. Une requête partagée (barre latérale, onglet du projet, page Statistiques), relue quand le
 * compte connecté change ; suspendue sans compte : relue pendant une déconnexion, elle recevrait un 401, annoncé comme
 * une session expirée. `available` : statistiques actives et au moins un espace lisible.
 */
export function useAnalyticsSpaces() {
  const { user } = useAuth()
  const { data, refresh } = useApiFetch('/api/admin/stats/spaces', {
    key: computed(() => `analytics-spaces:${user.value?.id ?? ''}`),
    enabled: () => Boolean(user.value),
  })
  const available = computed(() => Boolean(data.value?.enabled && (data.value.library || data.value.projects.length > 0)))
  return { spaces: data, available, refresh }
}
