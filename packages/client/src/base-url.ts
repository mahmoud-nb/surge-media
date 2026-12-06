/** Adresse de l'installation et de l'API, quelle que soit la forme donnée (avec ou sans `/api/v1`, barre finale). */
export function normalizeBaseUrl(value: string): { baseUrl: string, apiBaseUrl: string } {
  // Barres finales retirées par une boucle (pas d'expression régulière : `/\/+$/` est quadratique sur une longue
  // suite de `/` non finale, CodeQL js/polynomial-redos).
  let trimmed = value.trim()
  let end = trimmed.length
  while (end > 0 && trimmed[end - 1] === '/') end--
  trimmed = trimmed.slice(0, end)
  const baseUrl = trimmed.replace(/\/api\/v1$/, '')
  return { baseUrl, apiBaseUrl: `${baseUrl}/api/v1` }
}
