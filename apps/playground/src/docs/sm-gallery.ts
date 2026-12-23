import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmGallery',
  slug: 'sm-gallery',
  package: '@surge-media/vue',
  media: null,
  base: { query: { kind: 'image' } },
  credential: 'publishable',
  summary: {
    fr: 'Galerie : grille régulière de vignettes avec visionneuse, à partir de médias fournis par votre application (rendu serveur) ou d\'une liste lue page par page.',
    en: 'Gallery: even grid of thumbnails with a lightbox, from media your application provides (server rendering) or a list read page by page.',
  },
  props: {
    media: {
      type: 'Media[]',
      group: 'media',
      control: false,
      description: {
        fr: 'Médias à montrer, lus par votre application. Recommandé : rendus par le serveur, sans clé dans la page ni liste publique à activer.',
        en: 'Media to show, read by your application. Recommended: rendered by the server, with no key in the page and no public listing to turn on.',
      },
    },
    query: {
      type: 'MediaListFilters',
      group: 'media',
      control: { kind: 'mediaQuery' },
      description: {
        fr: 'Ou filtres d\'une liste lue par le client : genre, dossier, étiquettes, tri. Avec une clé publique, la liste publique du projet doit être activée.',
        en: 'Or filters of a list read by the client: kind, folder, tags, sort order. With a publishable key, the project must have its public listing turned on.',
      },
    },
    pageSize: {
      type: 'number',
      default: 24,
      group: 'media',
      control: { kind: 'number', min: 1, max: 100 },
      description: { fr: 'Médias par page de cette liste ; le bouton « Afficher plus de médias » lit la suivante.', en: 'Media per page of that list; the “Show more media” button reads the next one.' },
    },
    lightbox: {
      type: 'boolean',
      default: true,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Un clic ouvre la visionneuse ; sinon, seulement l\'événement open.', en: 'A click opens the lightbox; otherwise, only the open event.' },
    },
    size: {
      type: 'number',
      default: 240,
      group: 'framing',
      control: { kind: 'number', min: 64, max: 640 },
      description: { fr: 'Largeur minimale d\'une colonne, en pixels CSS : les colonnes s\'élargissent pour remplir la ligne.', en: 'Minimum column width, in CSS pixels: columns grow to fill the row.' },
    },
    fit: {
      type: '\'cover\' | \'contain\'',
      default: 'cover',
      group: 'framing',
      control: { kind: 'select', options: ['cover', 'contain'] },
      description: { fr: 'Images recadrées en carré autour de leur point d\'intérêt (cover) ou montrées entières (contain).', en: 'Images cropped to a square around their focal point (cover) or shown whole (contain).' },
    },
    captions: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Titre écrit sous chaque vignette ; rien pour un média sans titre.', en: 'Title written under each thumbnail; nothing for a media item without a title.' },
    },
    label: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Nom de la liste, pour les lecteurs d\'écran.', en: 'Name of the list, for screen readers.' },
    },
  },
  events: {
    open: { payload: '(media: Media, index: number)', description: { fr: 'Vignette activée : le média et sa place dans la galerie.', en: 'Thumbnail activated: the media item and its position in the gallery.' } },
  },
  slots: {
    empty: { props: '—', description: { fr: 'Remplace « Aucun média à afficher ».', en: 'Replaces “No media to show”.' } },
  },
  examples: [
    { id: 'pages', title: { fr: 'Page par page, avec les titres', en: 'Page by page, with titles' }, props: { pageSize: 6, captions: true } },
    { id: 'all', title: { fr: 'Tous les genres, petites vignettes', en: 'All kinds, small thumbnails' }, props: { query: {}, size: 140 } },
    { id: 'contain', title: { fr: 'Images entières', en: 'Whole images' }, props: { fit: 'contain' } },
  ],
})
