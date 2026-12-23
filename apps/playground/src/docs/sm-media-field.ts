import { PICKER_MODEL, PICKER_PROPS, PICKER_VALUE } from './picker-props'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmMediaField',
  slug: 'sm-media-field',
  package: '@surge-media/vue',
  media: null,
  credential: 'pick',
  base: { label: 'Photos' },
  model: PICKER_MODEL,
  summary: {
    fr: 'Champ de formulaire pour des médias : vignettes choisies, ordre, retrait, et SmMediaPicker pour en ajouter. Un média supprimé reste signalé, jamais retiré en silence.',
    en: 'Form field for media: selected thumbnails, order, removal, and SmMediaPicker to add more. A deleted media item stays flagged, never removed silently.',
  },
  props: {
    ...PICKER_PROPS,
    label: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Nom du champ, aussi titre de la fenêtre de choix (obligatoire).', en: 'Name of the field, also the title of the picker window (required).' },
    },
    help: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Aide, sous le nom.', en: 'Help text, under the name.' },
    },
    error: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Message d\'erreur de votre validation. focus(), sur la référence du composant, mène au champ.', en: 'Error message from your validation. focus(), on the component ref, moves to the field.' },
    },
    required: {
      type: 'boolean',
      default: false,
      group: 'accessibility',
      control: { kind: 'switch' },
      description: { fr: 'Montre que le champ est obligatoire ; la validation reste à l\'application.', en: 'Shows that the field is required; validation is up to the application.' },
    },
    disabled: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Champ désactivé, absent des données du formulaire.', en: 'Disabled field, left out of the form data.' },
    },
    name: {
      type: 'string',
      group: 'advanced',
      control: { kind: 'text', maxLength: 100 },
      description: { fr: 'Nom des champs masqués qui portent les identifiants, pour un formulaire HTML classique.', en: 'Name of the hidden inputs that carry the ids, for a plain HTML form.' },
    },
    modelValue: PICKER_VALUE,
  },
  events: {
    'change': { payload: 'Media[]', description: { fr: 'Valeur modifiée par l\'utilisateur : les médias choisis, dans l\'ordre.', en: 'Value changed by the user: the selected media, in order.' } },
    'error': { payload: 'SurgeApiError', description: { fr: 'Lecture refusée dans la fenêtre de choix.', en: 'Reading was refused in the picker window.' } },
    'update:modelValue': { payload: 'string | string[] | null', description: { fr: 'Nouvelle valeur du champ.', en: 'New field value.' } },
  },
  examples: [
    { id: 'gallery', title: { fr: 'Huit photos au plus, à ordonner', en: 'Up to eight photos, to put in order' }, props: { multiple: true, max: 8, accept: ['image'], name: 'photos' } },
    { id: 'invalid', title: { fr: 'Obligatoire, avec une aide et une erreur', en: 'Required, with help text and an error' }, props: { required: true, help: '1200 × 630', error: 'Photo ?' } },
  ],
})
