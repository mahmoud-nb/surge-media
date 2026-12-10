import { DERIVED_MISSING, NO_POSTER } from './scenarios'
import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmMedia',
  slug: 'sm-media',
  package: '@surge-media/vue',
  media: { kind: 'any', prop: 'media' },
  credential: 'publishable',
  summary: {
    fr: 'Affiche un média selon son genre : SmImage, SmVideo ou SmAudio ; lien vers le fichier pour un autre genre. Les attributs et props supplémentaires vont au composant choisi.',
    en: 'Displays a media item by kind: SmImage, SmVideo or SmAudio; a link to the file for any other kind. Extra attributes and props go to the chosen component.',
  },
  props: {
    media: {
      type: 'Media',
      group: 'media',
      control: false,
      description: { fr: 'Média à afficher, de n\'importe quel genre.', en: 'Media item to display, of any kind.' },
    },
  },
  events: {},
  slots: {
    fallback: {
      props: '{ media: Media }',
      description: { fr: 'Rendu d\'un genre sans composant (documents, à venir) ; sinon un lien de téléchargement.', en: 'Rendering for a kind without a component (documents, coming); otherwise a download link.' },
    },
  },
  examples: [],
  scenarios: [DERIVED_MISSING, NO_POSTER],
})
