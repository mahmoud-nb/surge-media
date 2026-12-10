/** Configuration publique du playground (vite.config.ts › define) : jamais la clé secrète. */
declare const __PLAYGROUND__: {
  /** `local` : core local (pnpm dev) ; `demo` : démo publique (pnpm dev:demo, pnpm build). */
  mode: 'local' | 'demo'
  baseUrl: string
  projectId: string
  publishableKey: string
  /** Minutes entre deux remises à zéro de la démo ; 0 hors démo. */
  demoResetInterval: number
  /** Adresse publique du playground (canonique, hreflang, sitemap, image OG) ; vide en local. */
  siteUrl: string
  /**
   * Dossier des médias proposés (`root` : hors dossier, en démo) ; vide : tout le projet. Les envois du
   * playground vont dans un dossier imposé et la démo ne les sert pas (DM8) : ils restent hors des listes.
   */
  catalogFolder: string
  versions: { client: string, vue: string }
}

declare module '*.css'
