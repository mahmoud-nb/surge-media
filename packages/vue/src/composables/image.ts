import {
  imageFailedEarly,
  type ImageStage,
  type Media,
  nextImageStage,
  type PlaceholderStyle,
  resolveAltText,
  transformMode,
  type TransformMode,
} from '@surge-media/client'
import { type ComputedRef, computed, onMounted, type Ref, ref, watch } from 'vue'
import { useSurgeMedia } from '../context'

/** Mode de transformation du média d'après la politique du projet (libres ou préréglages). */
export function useTransformMode(media: () => Pick<Media, 'urlTemplate'>): ComputedRef<TransformMode> {
  const { settings } = useSurgeMedia()
  return computed(() => transformMode(settings.value.policy, media()))
}

/**
 * Texte alternatif : `decorative` → vide ; sinon la propriété `alt`, puis celui du média. Une image
 * sans texte alternatif ni `decorative` est signalée une fois en développement (WCAG 1.1.1).
 */
export function useAltText(props: { media: Media, alt?: string, decorative?: boolean }): ComputedRef<string> {
  return computed(() => resolveAltText(props.media, props))
}

/**
 * Fond d'aperçu d'une image (couleur ou ThumbHash, core 0.3.0) tant qu'elle n'est pas chargée : retiré à son
 * événement `load`, ou dès le montage pour une image déjà chargée avant l'hydratation (rendu serveur, cache). Il ne
 * reste jamais derrière une image affichée (une image transparente laisserait voir la couleur). `key` : un
 * nouveau média (ou une nouvelle version) remet le fond jusqu'à son chargement.
 */
export function usePlaceholder(
  style: () => PlaceholderStyle,
  element: Ref<HTMLImageElement | null>,
  key: () => string,
): { style: ComputedRef<PlaceholderStyle>, markLoaded: () => void } {
  const loaded = ref(false)
  watch(key, () => { loaded.value = false })
  onMounted(() => {
    const image = element.value
    if (image?.complete && image.naturalWidth > 0) loaded.value = true
  })
  return {
    style: computed(() => (loaded.value ? {} : style())),
    markLoaded: () => { loaded.value = true },
  }
}

/**
 * Repli d'une image (architecture phase E, ED20) : dérivé demandé → fichier original (toujours servi,
 * sans transformation) → état d'erreur (`nextImageStage` du client). Une erreur survenue avant
 * l'hydratation (rendu serveur), donc avant que l'écouteur `error` existe, est rattrapée au montage
 * (`imageFailedEarly` : `decode()` n'échoue que pour une image réellement illisible).
 */
export function useImageFallback(
  media: () => Media,
  element: Ref<HTMLImageElement | null>,
  onFailure: (stage: ImageStage) => void,
): { stage: Ref<ImageStage>, handleError: () => void } {
  const stage = ref<ImageStage>('source')
  watch(() => `${media().id}:${media().version}:${media().url}`, () => { stage.value = 'source' })

  function handleError() {
    stage.value = nextImageStage(stage.value, media())
    onFailure(stage.value)
  }

  onMounted(() => {
    const image = element.value
    if (!image) return
    void imageFailedEarly(image).then((failed) => {
      if (failed && element.value === image && stage.value === 'source') handleError()
    })
  })
  return { stage, handleError }
}
