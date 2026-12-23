import { STATUS_SCENARIOS } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmProcessingStatus',
  slug: 'sm-processing-status',
  package: '@surge-media/vue',
  media: { kind: 'video', prop: 'processing' },
  credential: 'publishable',
  summary: {
    fr: 'État du traitement d\'une vidéo ou d\'un son : texte et icône fixe (aucune animation continue), progression nommée, raison d\'un échec, annonce aux seules transitions.',
    en: 'Processing state of a video or audio file: text and a static icon (no continuous animation), named progress, failure reason, announced on transitions only.',
  },
  props: {
    processing: {
      type: 'MediaProcessing | null',
      group: 'media',
      control: false,
      description: {
        fr: 'État du traitement (media.processing) ; l\'atelier le simule avec le scénario.',
        en: 'Processing state (media.processing); the workbench simulates it with the scenario.',
      },
    },
    compact: {
      type: 'boolean',
      default: false,
      group: 'framing',
      control: { kind: 'switch' },
      description: { fr: 'Icône seule, texte réservé aux lecteurs d\'écran (vignettes).', en: 'Icon only, text for screen readers (thumbnails).' },
    },
    live: {
      type: 'boolean',
      default: true,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Annoncer les transitions aux lecteurs d\'écran.', en: 'Announce transitions to screen readers.' },
    },
  },
  events: {},
  examples: [
    { id: 'compact', title: { fr: 'Icône seule', en: 'Icon only' }, props: { compact: true } },
    { id: 'failed', title: { fr: 'Échec avec sa raison', en: 'Failure with its reason' }, props: {}, scenario: 'too-long' },
  ],
  scenarios: STATUS_SCENARIOS,
  defaultScenario: 'processing',
})
