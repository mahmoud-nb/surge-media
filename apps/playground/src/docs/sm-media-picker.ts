import { PICKER_MODEL, PICKER_PROPS, PICKER_VALUE } from './picker-props'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmMediaPicker',
  slug: 'sm-media-picker',
  package: '@surge-media/vue',
  media: null,
  credential: 'pick',
  model: PICKER_MODEL,
  trigger: { fr: 'Choisir des médias', en: 'Choose media' },
  summary: {
    fr: 'Sélecteur de médias dans une fenêtre, avec un onglet d\'envoi : un clic choisit un média ; pour plusieurs, rien ne change avant « Ajouter ».',
    en: 'Media picker in a window, with an upload tab: one click picks a media item; for several, nothing changes until “Add”.',
  },
  props: {
    ...PICKER_PROPS,
    inline: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Dans la page, sans fenêtre : chaque choix est transmis aussitôt.', en: 'In the page, without a window: each choice is sent right away.' },
    },
    label: {
      type: 'string',
      group: 'accessibility',
      control: { kind: 'text', maxLength: 200 },
      description: { fr: 'Titre de la fenêtre.', en: 'Window title.' },
    },
    modelValue: PICKER_VALUE,
    open: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Fenêtre ouverte (v-model:open).', en: 'Whether the window is open (v-model:open).' },
    },
  },
  events: {
    'select': { payload: 'Media[]', description: { fr: 'Choix validé : les médias choisis, dans l\'ordre.', en: 'Selection confirmed: the selected media, in order.' } },
    'error': { payload: 'SurgeApiError', description: { fr: 'Lecture des médias, des dossiers ou des étiquettes refusée.', en: 'Reading media, folders or tags was refused.' } },
    'update:modelValue': { payload: 'string | string[] | null', description: { fr: 'Nouvelle valeur du choix.', en: 'New selection value.' } },
    'update:open': { payload: 'boolean', description: { fr: 'Fenêtre fermée (choix, Annuler, touche Échap).', en: 'Window closed (selection, Cancel, Escape key).' } },
  },
  slots: {
    item: { props: '{ media: Media, selected: boolean }', description: { fr: 'Contenu d\'un média de la liste.', en: 'Content of a media item in the list.' } },
    upload: { props: '{ uploader: object }', description: { fr: 'Remplace l\'envoi : <SmUploader v-bind="uploader" details /> demande un texte alternatif avant d\'envoyer.', en: 'Replaces the upload form: <SmUploader v-bind="uploader" details /> asks for alternative text before uploading.' } },
  },
  examples: [
    { id: 'multiple', title: { fr: 'Choisir jusqu\'à cinq images', en: 'Pick up to five images' }, props: { multiple: true, max: 5, accept: ['image'], preview: true } },
    { id: 'inline', title: { fr: 'Dans la page, sans fenêtre', en: 'In the page, without a window' }, props: { multiple: true, inline: true } },
  ],
})
