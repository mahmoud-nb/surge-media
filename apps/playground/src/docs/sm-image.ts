import { FORMAT_PROP, IMAGE_EVENTS, IMAGE_PROPS, IMAGE_TAIL_PROPS } from './image-props'
import { IMAGE_SCENARIOS } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmImage',
  slug: 'sm-image',
  package: '@surge-media/vue',
  media: { kind: 'image', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Image responsive : srcset en largeurs ou en densités, recadrage par le serveur autour du point d\'intérêt, préréglages, dimensions toujours posées, repli sur l\'original.',
    en: 'Responsive image: srcset by width or density, server-side crop around the focal point, presets, dimensions always set, fallback to the original.',
  },
  props: {
    ...IMAGE_PROPS,
    format: FORMAT_PROP,
    ...IMAGE_TAIL_PROPS,
  },
  events: IMAGE_EVENTS,
  scenarios: IMAGE_SCENARIOS,
  examples: [
    {
      id: 'fluid',
      title: { fr: 'Image fluide', en: 'Fluid image' },
      props: { sizes: '(min-width: 1100px) 520px, 100vw' },
    },
    {
      id: 'banner',
      title: { fr: 'Bannière pleine largeur', en: 'Full-width banner' },
      props: { aspect: '21/9', sizes: '100vw', priority: true },
    },
    {
      id: 'card',
      title: { fr: 'Carte 4/3', en: '4/3 card' },
      props: { aspect: '4/3', sizes: '(min-width: 768px) 33vw, 100vw' },
    },
    {
      id: 'thumbnail',
      title: { fr: 'Vignette carrée (densités)', en: 'Square thumbnail (densities)' },
      props: { width: 160, aspect: '1' },
    },
    {
      id: 'preset',
      title: { fr: 'Préréglage du projet', en: 'Project preset' },
      props: { preset: 'preview' },
    },
    {
      id: 'avif',
      title: { fr: 'AVIF, qualité 50', en: 'AVIF at quality 50' },
      props: { format: 'avif', transform: { quality: 50 }, sizes: '100vw' },
    },
  ],
})
