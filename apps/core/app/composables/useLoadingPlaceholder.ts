/**
 * Aperçu pendant le chargement d'une image de l'administration (architecture-integrations.md § 9) : la ThumbHash du
 * média, décodée dans le navigateur, en fond de l'élément `<img>` tant que l'image n'est pas chargée. Ajustée comme
 * l'image (`contain` pour une image en `object-contain` : la ThumbHash garde le rapport de l'image ; `cover` pour une
 * image dont la boîte a déjà ce rapport), elle garde la transparence d'une image transparente (le damier reste
 * visible). Retirée à l'événement `load`, ou dès le montage pour une image déjà chargée ; jamais derrière une image
 * affichée. Purement décorative : rien n'est annoncé aux lecteurs d'écran.
 */
import { thumbHashToDataURL } from 'thumbhash'
import type { CSSProperties, Ref } from 'vue'

/** Aperçu tel que le renvoie l'API de l'administration (`placeholder` des résumés et de la fiche). */
export interface LoadingPlaceholder {
  thumbhash: string
  color: string | null
}

const cache = new Map<string, string | null>()
const CACHE_SIZE = 256

/** ThumbHash décodée en image PNG (`data:`), ou null pour une valeur illisible ; mise en cache par valeur. */
function decodedThumbHash(hash: string): string | null {
  if (cache.has(hash)) return cache.get(hash)!
  let url: string | null
  try {
    const binary = atob(hash)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    url = thumbHashToDataURL(bytes)
  }
  catch {
    url = null
  }
  if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!)
  cache.set(hash, url)
  return url
}

/** Fond d'aperçu : ThumbHash ajustée comme l'image, sinon couleur moyenne (image opaque seulement), sinon rien. */
export function loadingPlaceholderStyle(placeholder: LoadingPlaceholder | null | undefined, fit: 'contain' | 'cover'): CSSProperties {
  if (!placeholder) return {}
  const url = decodedThumbHash(placeholder.thumbhash)
  if (url) return { backgroundImage: `url("${url}")`, backgroundSize: fit, backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }
  return placeholder.color && /^[0-9a-f]{6}$/i.test(placeholder.color) ? { backgroundColor: `#${placeholder.color}` } : {}
}

/**
 * Fond d'aperçu d'un `<img>` (`element`) jusqu'à son chargement. `source` : adresse de l'image ; une autre adresse
 * (nouvelle version, autre média) remet le fond jusqu'au chargement suivant.
 */
export function useLoadingPlaceholder(
  placeholder: () => LoadingPlaceholder | null | undefined,
  element: Readonly<Ref<HTMLImageElement | null>>,
  source: () => string | null | undefined,
  fit: 'contain' | 'cover' = 'contain',
) {
  const loaded = ref(false)
  watch(source, () => { loaded.value = false })
  function checkComplete() {
    const image = element.value
    if (image?.complete && image.naturalWidth > 0) loaded.value = true
  }
  onMounted(checkComplete)
  // Image remontée (affichage conditionnel) déjà chargée depuis le cache : pas d'événement `load` manqué.
  watch(element, checkComplete, { flush: 'post' })
  return {
    style: computed<CSSProperties>(() => (loaded.value ? {} : loadingPlaceholderStyle(placeholder(), fit))),
    onLoad: () => { loaded.value = true },
  }
}
