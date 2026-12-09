/** Configuration publique du playground (vite.config.ts › define) : jamais la clé secrète. */
declare const __PLAYGROUND__: {
  /** `local` : core local (pnpm dev) ; `demo` : démo publique (pnpm dev:demo, pnpm build). */
  mode: 'local' | 'demo'
  baseUrl: string
  projectId: string
  publishableKey: string
  /** Minutes entre deux remises à zéro de la démo ; 0 hors démo. */
  demoResetInterval: number
  /** Adresse publique du playground (canonique, hreflang) ; vide en local. */
  siteUrl: string
  versions: { client: string, vue: string }
}

declare module '*.css'
