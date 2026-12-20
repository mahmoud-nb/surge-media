import { placeholderProp } from './image-props'
import { VIDEO_SCENARIOS } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmVideo',
  slug: 'sm-video',
  package: '@surge-media/vue',
  media: { kind: 'video', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Lecteur vidéo natif : streaming adaptatif HLS (natif ou hls.js), sources AV1 puis H.264, affiche dimensionnée, sous-titres, suivi du traitement, mode ambiance muet avec bouton pause.',
    en: 'Native video player: adaptive HLS streaming (native or hls.js), AV1 then H.264 sources, sized poster, captions, processing follow-up, muted ambient mode with a pause button.',
  },
  props: {
    media: {
      type: 'Media',
      group: 'media',
      control: false,
      description: { fr: 'Vidéo à lire : objet Media lu par le client.', en: 'Video to play: a Media object read by the client.' },
    },
    controls: {
      type: 'boolean',
      default: true,
      group: 'playback',
      control: { kind: 'switch' },
      description: { fr: 'Commandes du lecteur natif.', en: 'Native player controls.' },
    },
    preload: {
      type: '\'none\' | \'metadata\' | \'auto\'',
      default: 'metadata',
      group: 'loading',
      control: { kind: 'select', options: ['none', 'metadata', 'auto'] },
      description: { fr: 'Préchargement par le navigateur.', en: 'Browser preloading.' },
    },
    lazy: {
      type: 'boolean',
      default: false,
      group: 'loading',
      control: { kind: 'switch' },
      description: { fr: 'Rien n\'est chargé avant que la vidéo approche de l\'écran.', en: 'Nothing loads until the video nears the viewport.' },
    },
    poster: {
      type: 'boolean | string',
      default: true,
      group: 'playback',
      control: { kind: 'switch' },
      description: { fr: 'Image d\'affiche : celle du média (vrai), une URL, ou aucune (faux).', en: 'Poster image: the media poster (true), a URL, or none (false).' },
    },
    posterWidth: {
      type: 'number',
      group: 'responsive',
      control: { kind: 'number', min: 16, max: 4096 },
      description: { fr: 'Largeur de l\'affiche demandée au serveur (sinon celle de la vidéo, 1280 px au plus).', en: 'Poster width requested from the server (otherwise the video width, 1280 px at most).' },
    },
    tracks: {
      type: 'boolean',
      default: true,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Pistes de texte du média (sous-titres, chapitres).', en: 'Text tracks of the media item (captions, chapters).' },
    },
    label: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 120 },
      description: { fr: 'Nom accessible du lecteur (sinon le titre du média).', en: 'Accessible name of the player (otherwise the media title).' },
    },
    ambient: {
      type: 'boolean',
      default: false,
      group: 'playback',
      control: { kind: 'switch' },
      description: {
        fr: 'Vidéo d\'ambiance : muette, en boucle, lancée seule (jamais si l\'utilisateur limite les animations), avec un bouton pause.',
        en: 'Ambient video: muted, looping, autoplaying (never when the user reduces motion), with a pause button.',
      },
    },
    watch: {
      type: 'boolean',
      default: true,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Suivre le traitement d\'une vidéo en préparation.', en: 'Follow the processing of a video being prepared.' },
    },
    width: {
      type: 'number',
      group: 'framing',
      control: { kind: 'number', min: 16, max: 4096 },
      description: { fr: 'Largeur d\'affichage (sinon celle de la vidéo, réduite à la place disponible).', en: 'Display width (otherwise the video width, shrunk to the available space).' },
    },
    height: {
      type: 'number',
      group: 'framing',
      control: { kind: 'number', min: 16, max: 4096 },
      description: { fr: 'Hauteur d\'affichage.', en: 'Display height.' },
    },
    streaming: {
      type: 'StreamingMode',
      default: 'auto',
      group: 'playback',
      control: { kind: 'select', options: ['auto', 'native', 'hlsjs', 'off'] },
      description: {
        fr: 'Streaming adaptatif : auto (natif, sinon hls.js), native seulement, hlsjs d\'abord, ou off (lecture progressive).',
        en: 'Adaptive streaming: auto (native, otherwise hls.js), native only, hlsjs first, or off (progressive playback).',
      },
    },
    placeholder: placeholderProp({
      fr: 'Aperçu de l\'affiche du média en fond du lecteur : color (par défaut), thumbhash ou none ; sinon le réglage global. Retiré au lancement de la lecture ; aucun avec une affiche fournie en URL.',
      en: 'Placeholder of the media poster behind the player: color (the default), thumbhash or none; otherwise the global setting. Removed when playback starts; none with a poster given as a URL.',
    }),
  },
  events: {
    update: {
      payload: 'Media',
      description: { fr: 'Média relu pendant le suivi du traitement.', en: 'Media item read again while following its processing.' },
    },
    error: {
      payload: '—',
      description: { fr: 'Aucune source n\'a pu être lue.', en: 'No source could be played.' },
    },
  },
  examples: [
    { id: 'ambient', title: { fr: 'Vidéo d\'ambiance', en: 'Ambient video' }, props: { ambient: true } },
    { id: 'lazy', title: { fr: 'Chargée à l\'approche', en: 'Loaded when near' }, props: { lazy: true, posterWidth: 640 } },
    { id: 'progressive', title: { fr: 'Lecture progressive', en: 'Progressive playback' }, props: { streaming: 'off' } },
    { id: 'processing', title: { fr: 'Vidéo en préparation', en: 'Video being prepared' }, props: {}, scenario: 'processing' },
  ],
  scenarios: VIDEO_SCENARIOS,
})
