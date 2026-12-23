import { placeholderProp } from './image-props'
import { ALL_MISSING, DERIVED_MISSING, NO_POSTER } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmThumbnail',
  slug: 'sm-thumbnail',
  package: '@surge-media/vue',
  media: { kind: 'any', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Vignette carrée de tout genre : image recadrée sur le point d\'intérêt, affiche d\'une vidéo avec pastille, pochette d\'un son, icône du genre sinon ; état du traitement.',
    en: 'Square thumbnail of any kind: image cropped on the focal point, video poster with a badge, audio cover, kind icon otherwise; processing state.',
  },
  props: {
    media: {
      type: 'Media',
      group: 'media',
      control: false,
      description: { fr: 'Média de la vignette, de n\'importe quel genre.', en: 'Media item of the thumbnail, of any kind.' },
    },
    size: {
      type: 'number',
      default: 160,
      group: 'framing',
      control: { kind: 'number', min: 32, max: 640 },
      description: { fr: 'Côté de la vignette, en pixels CSS.', en: 'Thumbnail side, in CSS pixels.' },
    },
    fluid: {
      type: 'boolean',
      default: false,
      group: 'framing',
      control: { kind: 'switch' },
      description: {
        fr: 'Remplit la largeur de son conteneur, comme dans une grille ; size reste la largeur prévue, pour choisir le fichier.',
        en: 'Fills the width of its container, as in a grid; size stays the expected width, used to pick the file.',
      },
    },
    fit: {
      type: '\'cover\' | \'contain\'',
      default: 'cover',
      group: 'framing',
      control: { kind: 'select', options: ['cover', 'contain'] },
      description: { fr: 'Image recadrée en carré autour de son point d\'intérêt (cover) ou montrée entière (contain).', en: 'Image cropped to a square around its focal point (cover) or shown whole (contain).' },
    },
    alt: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Texte alternatif (sinon celui du média).', en: 'Alternative text (otherwise the media one).' },
    },
    loading: {
      type: '\'lazy\' | \'eager\'',
      default: 'lazy',
      group: 'loading',
      control: { kind: 'select', options: ['lazy', 'eager'] },
      description: { fr: 'Chargement différé (lazy) ou immédiat (eager).', en: 'Deferred (lazy) or immediate (eager) loading.' },
    },
    placeholder: placeholderProp({
      fr: 'Aperçu pendant le chargement de la vignette : color (par défaut), thumbhash ou none ; sinon le réglage global. Retiré une fois l\'image chargée.',
      en: 'Placeholder while the thumbnail loads: color (the default), thumbhash or none; otherwise the global setting. Removed once the image has loaded.',
    }),
  },
  events: {},
  examples: [
    { id: 'small', title: { fr: 'Petite vignette', en: 'Small thumbnail' }, props: { size: 64 } },
    { id: 'large', title: { fr: 'Grande vignette', en: 'Large thumbnail' }, props: { size: 320, loading: 'eager' } },
    { id: 'whole', title: { fr: 'Image entière', en: 'Whole image' }, props: { size: 240, fit: 'contain' } },
  ],
  scenarios: [DERIVED_MISSING, ALL_MISSING, NO_POSTER],
})
