/**
 * En-têtes de sécurité du playground public (architecture-playground.md, § 8.1) : source unique de la politique
 * de sécurité du contenu (CSP). En production, Caddy les envoie (`deploy/Caddyfile`, dont un test vérifie qu'il
 * reprend exactement ces valeurs) ; le serveur de jetons les envoie aussi quand il sert lui-même les fichiers
 * construits (`PLAYGROUND_STATIC_DIR`, vérification locale : server/static.ts).
 *
 * Ce que la page charge :
 * - scripts, feuilles de style, polices et l'iframe de l'aperçu (`preview.html`) : même origine, aucun script ni
 *   style en ligne dans le HTML (thème appliqué par `/theme-init.js`, styles des composants posés par le DOM) ;
 * - médias, sous-titres et API : l'installation SurgeMedia (la démo) ;
 * - `blob:` : aperçu local d'un fichier choisi pour l'envoi (image, vidéo, son) et flux de hls.js (MediaSource) ;
 * - travailleur de hls.js créé depuis un `blob:` ; Shiki sans WebAssembly (moteur d'expressions régulières JS).
 */

/** Politique de sécurité du contenu pour une installation SurgeMedia (`https://demo.usesurgemedia.com`). */
export function contentSecurityPolicy(coreOrigin: string): string {
  const core = new URL(coreOrigin).origin
  return [
    `default-src 'self'`,
    `img-src 'self' data: blob: ${core}`,
    `media-src 'self' blob: ${core}`,
    `connect-src 'self' ${core}`,
    `worker-src 'self' blob:`,
    `frame-src 'self'`,
    `frame-ancestors 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
  ].join('; ')
}

/** En-têtes envoyés avec chaque réponse (pages, fichiers, `/api/*`). */
export function securityHeaders(coreOrigin: string): Record<string, string> {
  return {
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy': contentSecurityPolicy(coreOrigin),
  }
}

/** Fichiers construits à nom haché (`/assets/…`) : mis en cache un an ; le reste est revalidé à chaque visite. */
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'
export const REVALIDATE_CACHE = 'no-cache'
