/**
 * Destination après connexion : uniquement un chemin interne de l'administration, pour empêcher les redirections
 * ouvertes (?redirect=https://site-malveillant…). Le chemin est jugé après normalisation : `/admin/../api/…` sort de
 * l'administration.
 */
export function safeAdminRedirect(value: unknown, fallback = '/admin'): string {
  if (typeof value !== 'string' || !/^\/admin(?:[/?#]|$)/.test(value) || value.includes('//')) return fallback
  try {
    const { pathname, search, hash } = new URL(value, 'http://localhost')
    return /^\/admin(?:\/|$)/.test(pathname) && !pathname.includes('//') ? `${pathname}${search}${hash}` : fallback
  }
  catch {
    return fallback
  }
}
