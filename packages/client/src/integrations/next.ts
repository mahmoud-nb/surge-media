import { type SurgeIntegrationOptions, surgeIntegrationUrl, unsupportedSource } from './core'

/**
 * Chargeur `next/image` (`@surge-media/client/next`, architecture-integrations.md § 5) : traduit la largeur et la
 * qualité demandées par Next.js en URL de dérivé SurgeMedia. Fonction pure, sans import de `next`.
 *
 * ```ts
 * // image-loader.ts (next.config : images: { loader: 'custom', loaderFile: './image-loader.ts' })
 * 'use client'
 * import { createSurgeLoader } from '@surge-media/client/next'
 * export default createSurgeLoader({ baseURL: process.env.NEXT_PUBLIC_SURGE_MEDIA_URL })
 * ```
 */

/** Arguments d'un chargeur d'images de Next.js (`ImageLoaderProps`). */
export interface SurgeLoaderProps {
  src: string
  width: number
  quality?: number
}

/** Réglages du chargeur. */
export interface SurgeLoaderOptions extends SurgeIntegrationOptions {
  /**
   * Qualité par défaut de Next.js, omise de l'URL pour garder le défaut du serveur selon le format (75 ; `null` :
   * toujours écrire la qualité reçue).
   */
  defaultQuality?: number | null
}

const NEXT_DEFAULT_QUALITY = 75

/** Chargeur SurgeMedia pour `images.loaderFile` ou la prop `loader` de `<Image>`. */
export function createSurgeLoader(options: SurgeLoaderOptions = {}): (props: SurgeLoaderProps) => string {
  const defaultQuality = options.defaultQuality === undefined ? NEXT_DEFAULT_QUALITY : options.defaultQuality
  return ({ src, width, quality }) => {
    const url = surgeIntegrationUrl(src, {
      width,
      quality: quality === undefined || quality === defaultQuality ? undefined : quality,
    }, options)
    return url ?? unsupportedSource(src)
  }
}

/** Chargeur avec les réglages par défaut (source absolue ou `urlTemplate` de l'API, WebP). */
const surgeLoader: (props: SurgeLoaderProps) => string = createSurgeLoader()
export default surgeLoader

export { surgeImage } from './core'
export { placeholderColor, placeholderDataUrl, placeholderStyle } from '../ui/placeholder'
export type { SurgeImageProps, SurgeIntegrationOptions } from './core'
