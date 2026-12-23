import type { PropDoc } from './schema'

/** Props communes au sélecteur et au champ de formulaire (`MediaPickerOptions` du paquet Vue), dans l'ordre des composants. */
export const PICKER_PROPS = {
  multiple: {
    type: 'boolean',
    default: false,
    group: 'media',
    control: { kind: 'switch' },
    description: { fr: 'Plusieurs médias : la valeur est la liste de leurs identifiants, dans l\'ordre du choix.', en: 'Several media items: the value is the list of their ids, in selection order.' },
  },
  max: {
    type: 'number',
    group: 'media',
    control: { kind: 'number', min: 1, max: 100 },
    description: { fr: 'Nombre de médias au plus, avec multiple.', en: 'Maximum number of media items, with multiple.' },
  },
  accept: {
    type: '(\'image\' | \'video\' | \'audio\')[]',
    group: 'media',
    control: { kind: 'choices', options: ['image', 'video', 'audio'] },
    description: { fr: 'Genres acceptés, à choisir comme à envoyer ; tous par défaut.', en: 'Accepted kinds, to pick as well as to upload; all by default.' },
  },
  query: {
    type: 'MediaListFilters',
    group: 'media',
    control: false,
    description: {
      fr: 'Filtres imposés à la liste ; folder est le dossier de départ, où vont aussi les envois. Un simple affichage : pour limiter vraiment l\'accès, émettez le jeton avec folderId.',
      en: 'Filters imposed on the list; folder is the starting folder, where uploads go too. This only affects what is shown: to really limit access, issue the token with folderId.',
    },
  },
  upload: {
    type: 'boolean',
    default: true,
    group: 'upload',
    control: { kind: 'switch' },
    description: { fr: 'Onglet « Envoyer », si le jeton a media:upload.', en: '“Upload” tab, if the token has media:upload.' },
  },
  controls: {
    type: '(\'search\' | \'kind\' | \'visibility\' | \'tags\' | \'sort\' | \'layout\')[]',
    default: ['search', 'kind', 'sort', 'layout'],
    group: 'advanced',
    control: { kind: 'choices', options: ['search', 'kind', 'visibility', 'tags', 'sort', 'layout'] },
    description: { fr: 'Réglages montrés au-dessus de la liste.', en: 'Controls shown above the list.' },
  },
  folders: {
    type: 'boolean',
    default: true,
    group: 'advanced',
    control: { kind: 'switch' },
    description: { fr: 'Parcours des dossiers, avec un jeton délégué.', en: 'Folder browsing, with a delegated token.' },
  },
  folderActions: {
    type: 'boolean',
    default: false,
    group: 'advanced',
    control: { kind: 'switch' },
    description: { fr: 'Créer, renommer, déplacer et supprimer des dossiers, si le jeton a media:write.', en: 'Create, rename, move and delete folders, if the token has media:write.' },
  },
  preview: {
    type: 'boolean',
    default: false,
    group: 'advanced',
    control: { kind: 'switch' },
    description: { fr: '« Voir en grand » à côté de chaque média.', en: '“Enlarge” next to each media item.' },
  },
} as const satisfies Record<string, PropDoc>

export const PICKER_VALUE: PropDoc = {
  type: 'string | string[] | null',
  default: null,
  group: 'media',
  control: false,
  description: {
    fr: 'Valeur (v-model) : un identifiant ou null, ou la liste des identifiants avec multiple. Jamais une adresse : une URL signée expire.',
    en: 'Value (v-model): an id or null, or the list of ids with multiple. Never a URL: signed URLs expire.',
  },
}

export const PICKER_MODEL = { name: 'selected', prop: 'multiple', initial: { false: null, true: [] } } as const
