import { placeholderProp } from './image-props'
import { AUDIO_SCENARIOS } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmAudio',
  slug: 'sm-audio',
  package: '@surge-media/vue',
  media: { kind: 'audio', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Lecteur audio natif : sources dans l\'ordre du serveur, pochette, transcription synchronisée (chaque réplique place la lecture), jamais de lecture automatique.',
    en: 'Native audio player: sources in the server’s order, cover art, synced transcript (each cue seeks the player), never autoplays.',
  },
  props: {
    media: {
      type: 'Media',
      group: 'media',
      control: false,
      description: { fr: 'Son à lire : objet Media lu par le client.', en: 'Audio to play: a Media object read by the client.' },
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
    cover: {
      type: 'boolean',
      default: true,
      group: 'framing',
      control: { kind: 'switch' },
      description: { fr: 'Pochette à côté du lecteur, quand le son en a une.', en: 'Cover art next to the player, when the audio has one.' },
    },
    coverSize: {
      type: 'number',
      default: 96,
      group: 'framing',
      control: { kind: 'number', min: 32, max: 512 },
      description: { fr: 'Côté de la pochette, en pixels CSS.', en: 'Cover side, in CSS pixels.' },
    },
    transcript: {
      type: 'boolean',
      default: true,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Transcription synchronisée sous le lecteur (pistes captions et subtitles).', en: 'Synced transcript below the player (captions and subtitles tracks).' },
    },
    transcriptOpen: {
      type: 'boolean',
      default: true,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Transcription dépliée au départ.', en: 'Transcript expanded at first.' },
    },
    tracks: {
      type: 'boolean',
      default: true,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Pistes de texte dans le lecteur (sans elles, pas de transcription).', en: 'Text tracks in the player (without them, no transcript).' },
    },
    label: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 120 },
      description: { fr: 'Nom accessible du lecteur (sinon le titre du média, puis sa description courte).', en: 'Accessible name of the player (otherwise the media title, then its short description).' },
    },
    watch: {
      type: 'boolean',
      default: true,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Suivre la conversion d\'un son en préparation (AIFF, WMA…) : le lecteur apparaît dès que sa version est prête.', en: 'Follow the conversion of an audio file being prepared (AIFF, WMA…): the player appears as soon as its version is ready.' },
    },
    placeholder: placeholderProp({
      fr: 'Aperçu pendant le chargement de la pochette : color (par défaut), thumbhash ou none ; sinon le réglage global. Retiré une fois la pochette chargée.',
      en: 'Placeholder while the cover loads: color (the default), thumbhash or none; otherwise the global setting. Removed once the cover has loaded.',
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
  slots: {
    fallback: {
      props: '{ media: Media }',
      description: { fr: 'Texte des navigateurs qui ne lisent pas l\'élément audio.', en: 'Text for browsers that cannot play the audio element.' },
    },
  },
  examples: [
    { id: 'compact', title: { fr: 'Lecteur seul', en: 'Player only' }, props: { cover: false, transcript: false } },
    { id: 'large-cover', title: { fr: 'Grande pochette', en: 'Large cover' }, props: { coverSize: 160 } },
    { id: 'closed', title: { fr: 'Transcription repliée', en: 'Collapsed transcript' }, props: { transcriptOpen: false } },
    { id: 'no-cover', title: { fr: 'Son sans pochette', en: 'Audio without cover' }, props: {}, scenario: 'no-poster' },
  ],
  scenarios: AUDIO_SCENARIOS,
})
