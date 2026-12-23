import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmLightbox',
  slug: 'sm-lightbox',
  package: '@surge-media/vue',
  media: { kind: 'any', prop: 'list' },
  credential: 'publishable',
  trigger: { fr: 'Ouvrir la visionneuse', en: 'Open the lightbox' },
  summary: {
    fr: 'Visionneuse plein écran, un média à la fois : image adaptée à l\'écran, vidéo ou son ; boutons, flèches du clavier et glissement du doigt. SmGallery l\'utilise déjà.',
    en: 'Full-screen lightbox, one media item at a time: image fitted to the screen, video or audio; buttons, arrow keys and swiping. SmGallery already uses it.',
  },
  props: {
    media: {
      type: 'Media[]',
      group: 'media',
      control: false,
      description: { fr: 'Médias à parcourir, de n\'importe quel genre.', en: 'Media to browse, of any kind.' },
    },
    total: {
      type: 'number',
      group: 'media',
      control: false,
      description: { fr: 'Nombre total de médias, si media n\'en contient encore qu\'une partie (« 3 sur 312 »).', en: 'Total number of media, when media only holds some of them so far (“3 of 312”).' },
    },
    open: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Fenêtre ouverte (v-model:open).', en: 'Whether the window is open (v-model:open).' },
    },
    index: {
      type: 'number',
      default: 0,
      group: 'advanced',
      control: { kind: 'number', min: 0, max: 999 },
      description: { fr: 'Place du média affiché, à partir de 0 (v-model:index).', en: 'Position of the media item shown, starting at 0 (v-model:index).' },
    },
  },
  events: {
    'update:open': { payload: 'boolean', description: { fr: 'Fenêtre ouverte ou fermée (bouton, touche Échap).', en: 'Window opened or closed (button, Escape key).' } },
    'update:index': { payload: 'number', description: { fr: 'Autre média affiché.', en: 'Another media item is shown.' } },
  },
  examples: [
    { id: 'third', title: { fr: 'Ouverte sur le troisième média', en: 'Open on the third media item' }, props: { open: true, index: 2 } },
  ],
})
