import { shallowRef, watch, type Ref } from 'vue'
import type { PreviewResource } from '../preview/bridge'

/**
 * Format et poids des fichiers réellement chargés par l'aperçu (PG16) : une requête `HEAD` par adresse (en-têtes
 * `Content-Type` et `Content-Length`, lisibles en CORS), gardée en cache. Sans réponse, le fichier reste listé.
 */
export interface ResourceDetails extends PreviewResource {
  /** Type MIME servi, null si inconnu. */
  type: string | null
  /** Poids en octets, null si inconnu. */
  size: number | null
}

const cache = new Map<string, Promise<{ type: string | null, size: number | null }>>()

/** Type et poids d'un fichier (`HEAD`, en cache). */
export function fetchResourceHead(url: string) {
  let request = cache.get(url)
  if (!request) {
    request = fetch(url, { method: 'HEAD', credentials: 'omit' }).then((response) => {
      if (!response.ok) return { type: null, size: null }
      const length = Number(response.headers.get('content-length'))
      return { type: response.headers.get('content-type')?.split(';')[0]?.trim() ?? null, size: Number.isFinite(length) && length > 0 ? length : null }
    }, () => ({ type: null, size: null }))
    cache.set(url, request)
  }
  return request
}

/** Format lisible d'un type MIME (`image/avif` → `AVIF`). */
export function formatLabel(type: string | null): string | null {
  const subtype = type?.split('/')[1]
  return subtype ? subtype.replace(/^x-/, '').toUpperCase() : null
}

export function useResourceDetails(resources: Ref<PreviewResource[]>) {
  const details = shallowRef<ResourceDetails[]>([])
  let request = 0
  watch(resources, async (items) => {
    const current = ++request
    const unique = [...new Map(items.map(item => [item.url, item])).values()]
    const results = await Promise.all(unique.map(async item => ({ ...item, ...await fetchResourceHead(item.url) })))
    if (current === request) details.value = results
  }, { immediate: true })
  return details
}
