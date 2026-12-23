/**
 * Référencement du playground public (architecture-playground.md, § 8.3, PG15) : pages indexées, `sitemap.xml` et
 * `robots.txt` produits à la construction (vite.config.ts) quand `PLAYGROUND_SITE_URL` est renseignée. Module sans
 * dépendance : lu par Vite (Node) et par les tests, qui vérifient que la liste suit les routes et les ateliers.
 */

/** Langues des adresses (`/fr/…`, `/en/…`), dans l'ordre de `src/i18n`. */
export const SITE_LOCALES = ['fr', 'en'] as const

/**
 * Pages indexées, sans la langue. Un atelier à plusieurs composants a une adresse par composant ; le premier est
 * à l'adresse de la page (`images`, pas `images/sm-image`). La page 404 n'y est pas (elle demande `noindex`).
 */
export const INDEXED_PATHS = [
  '',
  'install',
  'frameworks',
  'images',
  'images/sm-picture',
  'videos',
  'audio',
  'media',
  'media/sm-thumbnail',
  'media/sm-processing-status',
  'browse',
  'browse/sm-lightbox',
  'browse/sm-media-browser',
  'browse/sm-media-picker',
  'browse/sm-media-field',
  'upload',
  'recipes/private',
  'recipes/product-form',
  'recipes/publishable-key',
  'recipes/fallbacks',
  'recipes/focal-point',
  'recipes/art-direction',
  'recipes/placeholders',
  'tools/url-builder',
] as const

/** Adresse d'une page dans une langue (`https://…/fr`, `https://…/fr/install`). */
export function pageUrl(siteUrl: string, locale: string, path: string): string {
  return `${siteUrl.replace(/\/$/, '')}/${locale}${path ? `/${path}` : ''}`
}

/**
 * Version sans langue d'une page (`hreflang="x-default"`) : l'adresse sans préfixe redirige vers la langue du
 * visiteur (dernier choix, sinon celle du navigateur, sinon le français).
 */
export function defaultUrl(siteUrl: string, path: string): string {
  return `${siteUrl.replace(/\/$/, '')}/${path}`
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** `sitemap.xml` : chaque page dans chaque langue, avec ses versions dans les autres langues et `x-default`. */
export function sitemapXml(siteUrl: string, paths: readonly string[] = INDEXED_PATHS): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ]
  for (const path of paths) {
    const alternates = [
      ...SITE_LOCALES.map(code => `    <xhtml:link rel="alternate" hreflang="${code}" href="${escapeXml(pageUrl(siteUrl, code, path))}"/>`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(defaultUrl(siteUrl, path))}"/>`,
    ]
    for (const locale of SITE_LOCALES) {
      lines.push('  <url>', `    <loc>${escapeXml(pageUrl(siteUrl, locale, path))}</loc>`, ...alternates, '  </url>')
    }
  }
  lines.push('</urlset>', '')
  return lines.join('\n')
}

/**
 * `robots.txt` : tout est indexable (documentation), sauf l'API du serveur de jetons. L'iframe de l'aperçu
 * (`preview.html`) reste lisible par les robots : sa balise `noindex` ne serait pas lue derrière un `Disallow`
 * (même raisonnement que DM13 pour la démo).
 */
export function robotsTxt(siteUrl: string): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    `Sitemap: ${siteUrl.replace(/\/$/, '')}/sitemap.xml`,
    '',
  ].join('\n')
}
