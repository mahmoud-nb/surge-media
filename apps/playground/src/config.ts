/** Configuration publique (vite.config.ts › define, PG1) et adresses du projet. */
export const config = __PLAYGROUND__

/** Adresse du core et projet renseignés : sans eux, rien ne se charge. */
export const configured = Boolean(config.baseUrl && config.projectId)
export const isDemo = config.mode === 'demo'

export const REPOSITORY_URL = 'https://github.com/mahmoud-nb/surge-media'
export const DEMO_URL = 'https://demo.usesurgemedia.com'

/** Site et documentation : anglais à la racine, français sous /fr/ (apps/website). */
export function websiteUrl(locale: 'fr' | 'en', path = ''): string {
  return `https://usesurgemedia.com/${locale === 'fr' ? 'fr/' : ''}${path}`
}
