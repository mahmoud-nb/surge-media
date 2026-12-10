import { FORMATS_PROP, IMAGE_EVENTS, IMAGE_PROPS, IMAGE_TAIL_PROPS } from './image-props'
import { IMAGE_SCENARIOS } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmPicture',
  slug: 'sm-picture',
  package: '@surge-media/vue',
  media: { kind: 'image', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Élément picture : une source par format activé (AVIF, WebP) et une image de repli ; direction artistique par media query. Mêmes props et même repli que SmImage.',
    en: 'Picture element: one source per enabled format (AVIF, WebP) and a fallback image; art direction by media query. Same props and fallback as SmImage.',
  },
  props: {
    ...IMAGE_PROPS,
    formats: FORMATS_PROP,
    sources: {
      type: 'PictureArtSource[]',
      default: [],
      group: 'framing',
      control: { kind: 'artSources' },
      description: {
        fr: 'Cadrages par media query, du plus spécifique au plus général.',
        en: 'Framing per media query, from the most specific to the most general.',
      },
    },
    ...IMAGE_TAIL_PROPS,
  },
  events: IMAGE_EVENTS,
  scenarios: IMAGE_SCENARIOS,
  examples: [
    {
      id: 'art-direction',
      title: { fr: 'Direction artistique : carré sur mobile', en: 'Art direction: square on mobile' },
      props: { sources: [{ media: '(max-width: 640px)', aspect: '1' }], sizes: '100vw' },
    },
    {
      id: 'banner',
      title: { fr: 'Bannière pleine largeur', en: 'Full-width banner' },
      props: { aspect: '21/9', sizes: '100vw', priority: true },
    },
    {
      id: 'formats',
      title: { fr: 'AVIF et JPEG seulement', en: 'AVIF and JPEG only' },
      props: { formats: ['avif', 'jpeg'], sizes: '(min-width: 960px) 50vw, 100vw' },
    },
  ],
})
