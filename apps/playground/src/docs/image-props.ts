import type { PropDoc } from './schema'
import { isAspect } from './values'

/** `sizes` : largeurs et media queries, sans balise ni guillemet. */
export function isSizes(value: string): boolean {
  return value.length <= 200 && /^[\w\s(),.:%/-]+$/.test(value)
}

const FORMATS = ['avif', 'webp', 'jpeg', 'png'] as const

/** Option `placeholder` (core 0.3.0) : aperçu pendant le chargement, décrit pour chaque composant. */
export function placeholderProp(description: PropDoc['description']): PropDoc {
  return {
    type: '\'color\' | \'thumbhash\' | \'none\'',
    group: 'loading',
    control: { kind: 'select', options: ['color', 'thumbhash', 'none'] },
    description,
  }
}

/** Props communes aux composants d'image (SmImage, SmPicture), dans l'ordre des composants. */
export const IMAGE_PROPS = {
  media: {
    type: 'Media',
    group: 'media',
    control: false,
    description: {
      fr: 'Média à afficher : objet Media lu par le client (client.media.get(), useMedia()).',
      en: 'Media item to display: a Media object read by the client (client.media.get(), useMedia()).',
    },
  },
  alt: {
    type: 'string',
    group: 'accessibility',
    control: { kind: 'text', maxLength: 300 },
    description: { fr: 'Texte alternatif ; sinon celui du média.', en: 'Alternative text; otherwise the media item’s own.' },
  },
  decorative: {
    type: 'boolean',
    default: false,
    group: 'accessibility',
    control: { kind: 'switch' },
    description: { fr: 'Image purement décorative : texte alternatif vide.', en: 'Purely decorative image: empty alternative text.' },
  },
  width: {
    type: 'number',
    group: 'framing',
    control: { kind: 'number', min: 16, max: 4096 },
    description: {
      fr: 'Largeur d\'affichage fixe en pixels CSS : srcset en densités 1x, 2x, 3x.',
      en: 'Fixed display width in CSS pixels: srcset by density (1x, 2x, 3x).',
    },
  },
  height: {
    type: 'number',
    group: 'framing',
    control: { kind: 'number', min: 16, max: 4096 },
    description: { fr: 'Hauteur d\'affichage fixe en pixels CSS.', en: 'Fixed display height in CSS pixels.' },
  },
  aspect: {
    type: 'number | string',
    group: 'framing',
    control: { kind: 'text', suggestions: ['16/9', '4/3', '1', '3/4', '21/9'], validate: isAspect },
    description: {
      fr: 'Rapport imposé (16/9, 1, 4:3) : recadrage par le serveur, centré sur le point d\'intérêt.',
      en: 'Forced aspect ratio (16/9, 1, 4:3): cropped by the server around the focal point.',
    },
  },
  fit: {
    type: '\'cover\' | \'contain\' | \'inside\'',
    group: 'framing',
    control: { kind: 'select', options: ['cover', 'contain', 'inside'] },
    description: {
      fr: 'Ajustement dans le cadre ; cover par défaut avec un rapport.',
      en: 'How the image fits the frame; cover by default with an aspect ratio.',
    },
  },
  transform: {
    type: 'ImageTransform',
    group: 'advanced',
    control: { kind: 'transform' },
    description: { fr: 'Autres paramètres : qualité, rotation, miroir, fond.', en: 'Other parameters: quality, rotation, flip, background.' },
  },
  preset: {
    type: 'string',
    group: 'responsive',
    control: { kind: 'preset' },
    description: { fr: 'Préréglage du projet.', en: 'Project preset.' },
  },
  presets: {
    type: 'string[]',
    group: 'responsive',
    control: { kind: 'presets' },
    description: {
      fr: 'Préréglages formant le srcset (politique « préréglages seulement »).',
      en: 'Presets that make up the srcset (“presets only” policy).',
    },
  },
} satisfies Record<string, PropDoc>

/** Props communes placées après `format` / `formats` et `sources`. */
export const IMAGE_TAIL_PROPS = {
  widths: {
    type: 'number[]',
    group: 'responsive',
    control: { kind: 'numberList', min: 16, max: 8192, maxItems: 12, suggestions: ['480,960,1440', '320,640,960,1280,1920'] },
    description: { fr: 'Largeurs du srcset, en pixels ; sinon celles du client.', en: 'Widths of the srcset, in pixels; otherwise the client’s.' },
  },
  sizes: {
    type: 'string',
    group: 'responsive',
    control: {
      kind: 'text',
      suggestions: ['100vw', '(min-width: 960px) 50vw, 100vw', '(min-width: 1100px) 520px, 100vw', '320px'],
      validate: isSizes,
    },
    description: {
      fr: 'Largeur d\'affichage selon la fenêtre : le navigateur choisit le fichier du srcset.',
      en: 'Display width depending on the viewport: the browser picks the srcset file.',
    },
  },
  loading: {
    type: '\'lazy\' | \'eager\'',
    default: 'lazy',
    group: 'loading',
    control: { kind: 'select', options: ['lazy', 'eager'] },
    description: { fr: 'Chargement différé (lazy) ou immédiat (eager).', en: 'Deferred (lazy) or immediate (eager) loading.' },
  },
  fetchpriority: {
    type: '\'high\' | \'low\' | \'auto\'',
    group: 'loading',
    control: { kind: 'select', options: ['high', 'low', 'auto'] },
    description: { fr: 'Priorité de téléchargement indiquée au navigateur.', en: 'Download priority hint for the browser.' },
  },
  decoding: {
    type: '\'async\' | \'sync\' | \'auto\'',
    default: 'async',
    group: 'loading',
    control: { kind: 'select', options: ['async', 'sync', 'auto'] },
    description: { fr: 'Décodage de l\'image : asynchrone par défaut.', en: 'Image decoding: asynchronous by default.' },
  },
  priority: {
    type: 'boolean',
    default: false,
    group: 'loading',
    control: { kind: 'switch' },
    description: {
      fr: 'Image prioritaire (au-dessus de la ligne de flottaison) : chargement immédiat et prioritaire.',
      en: 'Priority image (above the fold): loaded immediately, with high priority.',
    },
  },
  objectFit: {
    type: '\'cover\' | \'contain\'',
    group: 'framing',
    control: { kind: 'select', options: ['cover', 'contain'] },
    description: {
      fr: 'Remplit son conteneur, recadrée par le navigateur sur le point d\'intérêt.',
      en: 'Fills its container, cropped by the browser around the focal point.',
    },
  },
  placeholder: placeholderProp({
    fr: 'Aperçu pendant le chargement : color (couleur moyenne, par défaut), thumbhash (image floue, 6 Kio environ dans le HTML) ou none ; sinon le réglage global (defaults.placeholder). Retiré une fois l\'image chargée ; jamais de couleur pour une image transparente.',
    en: 'Placeholder while loading: color (average color, the default), thumbhash (blurred image, about 6 KiB in the HTML) or none; otherwise the global setting (defaults.placeholder). Removed once the image has loaded; never a color for a transparent image.',
  }),
} satisfies Record<string, PropDoc>

export const FORMAT_PROP = {
  type: 'TransformFormat',
  group: 'responsive',
  control: { kind: 'select', options: FORMATS },
  description: {
    fr: 'Format demandé, s\'il est activé sur le serveur ; WebP par défaut.',
    en: 'Requested format, if enabled on the server; WebP by default.',
  },
} satisfies PropDoc

export const FORMATS_PROP = {
  type: 'TransformFormat[]',
  group: 'responsive',
  control: { kind: 'choices', options: FORMATS },
  description: { fr: 'Formats proposés, parmi ceux activés sur le serveur.', en: 'Formats offered, among those enabled on the server.' },
} satisfies PropDoc

export const IMAGE_EVENTS = {
  load: {
    payload: 'Event',
    description: { fr: 'L\'image est chargée.', en: 'The image loaded.' },
  },
  error: {
    payload: 'ImageStage',
    description: {
      fr: 'Le dérivé (stage original) puis l\'original (stage error) n\'ont pas pu être affichés.',
      en: 'The derivative (stage original), then the original (stage error) could not be displayed.',
    },
  },
}
