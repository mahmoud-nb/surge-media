import type { Media } from '../types'
import { imageSource } from './image'
import type { DisplaySettings } from './settings'

/**
 * Logique de la galerie et de la visionneuse sans framework : noms des médias, grille, taille d'un média agrandi,
 * clavier, glissement du doigt, image voisine chargée d'avance, styles en ligne.
 */

/** Nom d'un média : son titre, sinon le nom de son fichier. */
export function mediaName(media: Pick<Media, 'title' | 'filename'>): string {
  return media.title || media.filename
}

/** Nom accessible d'un média montré sans texte à côté : texte alternatif, sinon titre, sinon nom du fichier. */
export function mediaAlt(media: Pick<Media, 'altText' | 'title' | 'filename'>): string {
  return media.altText || mediaName(media)
}

/**
 * Grille régulière de la galerie : colonnes d'au moins `size` pixels, élargies pour remplir la ligne (une seule si
 * la place manque). Espacement : variable `--sm-gallery-gap`.
 */
export function galleryListStyle(size: number) {
  return {
    display: 'grid',
    gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))`,
    gap: 'var(--sm-gallery-gap, 0.75rem)',
    margin: '0',
    padding: '0',
    listStyle: 'none',
  } as const
}

/** Bouton d'une vignette : toute la case, sans l'apparence d'un bouton. */
export const GALLERY_BUTTON_STYLE = {
  display: 'block',
  width: '100%',
  margin: '0',
  padding: '0',
  border: '0',
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'inherit',
  cursor: 'pointer',
} as const

/** Place d'un média dans une liste, ramenée entre 0 et la dernière. */
export function clampIndex(index: number, length: number): number {
  return Math.min(Math.max(0, Math.trunc(index) || 0), Math.max(0, length - 1))
}

/** Médias restant à droite du média affiché en dessous desquels une galerie demande sa page suivante. */
export const LIGHTBOX_LOAD_AHEAD = 3

/** Fenêtre de la visionneuse : tout l'écran. Jamais de `display` ici : il montrerait une fenêtre fermée. */
export const LIGHTBOX_STYLE = {
  position: 'fixed',
  inset: '0',
  boxSizing: 'border-box',
  width: '100%',
  height: '100%',
  maxWidth: 'none',
  maxHeight: 'none',
  margin: '0',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  overscrollBehavior: 'contain',
} as const

/**
 * Disposition de la visionneuse. Par défaut (petit écran), les boutons Précédent et Suivant sont sous le média, qui
 * garde toute la largeur ; la feuille de style les met de chaque côté sur un grand écran, par la variable
 * `--sm-lightbox-grid`.
 */
export const LIGHTBOX_LAYOUT_STYLE = {
  display: 'grid',
  grid: 'var(--sm-lightbox-grid, "position position close" auto "stage stage stage" minmax(0, 1fr) "previous caption next" auto / auto minmax(0, 1fr) auto)',
  alignItems: 'center',
  boxSizing: 'border-box',
  height: '100%',
} as const

/** Zone du média : référence de sa taille (unités `cqw` et `cqh`). */
export const LIGHTBOX_STAGE_STYLE = {
  gridArea: 'stage',
  containerType: 'size',
  display: 'grid',
  placeItems: 'safe center',
  alignSelf: 'stretch',
  minWidth: '0',
  minHeight: '0',
  overflow: 'auto',
} as const

/** Largeur d'un son agrandi, dont la transcription reste lisible. */
const AUDIO_WIDTH = '40rem'
/** Grille : une image, élément en ligne, laisserait sinon sous elle la place des jambages, donc une barre de défilement. */
const FRAME = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' } as const

/**
 * Cadre d'un média agrandi : le plus grand possible dans la zone, sans dépasser sa taille réelle ni changer ses
 * proportions (une petite image n'est pas agrandie). Dimensions inconnues : toute la largeur.
 */
export function lightboxFrameStyle(media: Pick<Media, 'kind' | 'width' | 'height' | 'poster'>) {
  if (media.kind === 'audio') return { ...FRAME, width: `min(100cqw, ${AUDIO_WIDTH})` }
  const { width, height } = media.width && media.height ? { width: media.width, height: media.height } : media.poster ?? { width: 0, height: 0 }
  if (!width || !height) return { ...FRAME, width: '100cqw' }
  // Un peu moins que la hauteur : les tailles des fichiers sont arrondies au pixel, une barre de défilement paraîtrait.
  return { ...FRAME, width: `min(100cqw, ${width}px, ${round((99.5 * width) / height)}cqh)` }
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** Attribut `sizes` d'une image agrandie : la largeur de l'écran, ou celle que permet sa hauteur. */
export function lightboxSizes(media: Pick<Media, 'width' | 'height'>): string {
  return media.width && media.height ? `min(100vw, ${round((100 * media.width) / media.height)}vh)` : '100vw'
}

/** Éléments où les flèches du clavier servent déjà : lecteurs, champs, listes. */
const ARROW_OWNERS = 'video, audio, input, select, textarea, [contenteditable]:not([contenteditable="false"])'

/** Déplacement demandé par une touche : -1 (précédent), 1 (suivant) ou 0 (rien, ou touche destinée au lecteur). */
export function lightboxKeyStep(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'>): -1 | 0 | 1 {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0
  const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  const target = event.target as Partial<Element> | null
  return step !== 0 && target?.closest?.(ARROW_OWNERS) ? 0 : step
}

/** Distance minimale d'un glissement, en pixels CSS. */
export const SWIPE_DISTANCE = 50

interface Point { readonly clientX: number, readonly clientY: number }

/**
 * Suit le glissement d'un doigt sur `element` : vers la gauche, le média suivant ; vers la droite, le précédent.
 * Ignoré à deux doigts, dans une page agrandie (le doigt la déplace) et sur un lecteur (le doigt avance la lecture). Rend
 * la fonction qui arrête le suivi.
 */
export function watchSwipe(element: HTMLElement, onStep: (step: -1 | 1) => void): () => void {
  let start: Point | null = null
  function onStart(event: TouchEvent) {
    const zoomed = (window.visualViewport?.scale ?? 1) > 1.01
    const player = (event.target as Partial<Element> | null)?.closest?.(ARROW_OWNERS)
    start = event.touches.length === 1 && !zoomed && !player ? event.touches[0]! : null
  }
  function onEnd(event: TouchEvent) {
    const end = event.changedTouches[0]
    const step = start && end ? swipeStep(start, end) : 0
    start = null
    if (step !== 0) onStep(step)
  }
  function onCancel() {
    start = null
  }
  element.addEventListener('touchstart', onStart, { passive: true })
  element.addEventListener('touchend', onEnd, { passive: true })
  element.addEventListener('touchcancel', onCancel, { passive: true })
  return () => {
    element.removeEventListener('touchstart', onStart)
    element.removeEventListener('touchend', onEnd)
    element.removeEventListener('touchcancel', onCancel)
  }
}

/** Sens d'un glissement : franchement horizontal et assez long, sinon 0. */
export function swipeStep(start: Point, end: Point): -1 | 0 | 1 {
  const x = end.clientX - start.clientX
  const y = end.clientY - start.clientY
  if (Math.abs(x) < SWIPE_DISTANCE || Math.abs(x) < Math.abs(y) * 2) return 0
  return x < 0 ? 1 : -1
}

/**
 * Charge d'avance une image de la visionneuse, avec les mêmes adresses que son affichage (elle sort alors du cache).
 * Sans effet pour une vidéo ou un son, ni quand le navigateur demande d'économiser les données.
 */
export function preloadLightboxImage(media: Media | undefined, display: DisplaySettings): void {
  if (!media || media.kind !== 'image' || typeof Image === 'undefined') return
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
  const set = imageSource(media, { sizes: lightboxSizes(media) }, display)
  const image = new Image()
  if (set.srcset) {
    image.sizes = set.sizes ?? ''
    image.srcset = set.srcset
  }
  image.src = set.src
}
