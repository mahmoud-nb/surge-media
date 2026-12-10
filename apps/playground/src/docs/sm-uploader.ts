import { defineComponentDoc } from './schema'

export default defineComponentDoc({
  name: 'SmUploader',
  slug: 'sm-uploader',
  package: '@surge-media/vue',
  media: null,
  credential: 'upload',
  summary: {
    fr: 'Envoi de fichiers : zone de dépôt et bouton, contrôle des types et des tailles selon les règles du serveur, file avec progression, nouvel essai, aperçu local, affiche capturée pour une vidéo.',
    en: 'File upload: drop zone and button, type and size checks from the server rules, queue with progress, retry, local preview, captured poster for a video.',
  },
  props: {
    kinds: {
      type: 'MediaKind[]',
      group: 'upload',
      control: { kind: 'choices', options: ['image', 'video', 'audio'] },
      description: { fr: 'Genres proposés (parmi ceux que les règles acceptent) ; tous par défaut.', en: 'Kinds offered (among those the rules accept); all by default.' },
    },
    multiple: {
      type: 'boolean',
      default: true,
      group: 'upload',
      control: { kind: 'switch' },
      description: { fr: 'Plusieurs fichiers à la fois.', en: 'Several files at once.' },
    },
    visibility: {
      type: 'MediaVisibility',
      group: 'upload',
      control: { kind: 'select', options: ['public', 'private'] },
      description: { fr: 'Visibilité des fichiers envoyés (public par défaut côté serveur).', en: 'Visibility of uploaded files (public by default on the server).' },
    },
    chooseVisibility: {
      type: 'boolean',
      default: false,
      group: 'upload',
      control: { kind: 'switch' },
      description: { fr: 'Laisser l\'utilisateur choisir la visibilité (sauf si le jeton l\'impose).', en: 'Let the user choose the visibility (unless the token enforces it).' },
    },
    folderId: {
      type: 'string',
      group: 'upload',
      control: false,
      description: {
        fr: 'Dossier du projet où ranger les fichiers (sauf si le jeton l\'impose, comme ici).',
        en: 'Project folder for the files (unless the token enforces one, as here).',
      },
    },
    details: {
      type: 'boolean',
      default: false,
      group: 'upload',
      control: { kind: 'switch' },
      description: { fr: 'Titre et texte alternatif saisis avant l\'envoi, puis « Envoyer les fichiers ».', en: 'Title and alternative text entered before sending, then “Upload files”.' },
    },
    capture: {
      type: '\'user\' | \'environment\'',
      group: 'upload',
      control: { kind: 'select', options: ['user', 'environment'] },
      description: { fr: 'Appareil photo du mobile : avant (user) ou arrière (environment).', en: 'Mobile camera: front (user) or back (environment).' },
    },
    concurrency: {
      type: 'number',
      default: 2,
      group: 'advanced',
      control: { kind: 'number', min: 1, max: 6 },
      description: { fr: 'Envois simultanés.', en: 'Simultaneous uploads.' },
    },
    posterCapture: {
      type: 'boolean',
      default: true,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Affiche capturée dans le navigateur pendant l\'envoi d\'une vidéo.', en: 'Poster captured in the browser while a video uploads.' },
    },
    confirmLeave: {
      type: 'boolean',
      default: true,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Confirmation du navigateur avant de quitter la page pendant un envoi.', en: 'Browser confirmation before leaving the page during an upload.' },
    },
    disabled: {
      type: 'boolean',
      default: false,
      group: 'advanced',
      control: { kind: 'switch' },
      description: { fr: 'Envoi désactivé.', en: 'Upload disabled.' },
    },
    rules: {
      type: 'UploadRules | null',
      group: 'advanced',
      control: false,
      description: { fr: 'Règles d\'envoi déjà lues ; sinon lues par le client du plugin (GET /me).', en: 'Upload rules already read; otherwise read by the plugin client (GET /me).' },
    },
  },
  events: {
    uploaded: {
      payload: 'Media',
      description: { fr: 'Un fichier est envoyé (avec son affiche pour une vidéo).', en: 'A file is uploaded (with its poster for a video).' },
    },
    error: {
      payload: 'UploadItem',
      description: { fr: 'Un fichier est refusé (pré-contrôle) ou son envoi a échoué.', en: 'A file is refused (pre-check) or its upload failed.' },
    },
    done: {
      payload: 'Media[]',
      description: { fr: 'Fin de file : médias envoyés depuis la précédente.', en: 'Queue finished: media uploaded since the previous one.' },
    },
    change: {
      payload: 'readonly UploadItem[]',
      description: { fr: 'File modifiée.', en: 'Queue changed.' },
    },
  },
  slots: {
    label: {
      props: '—',
      description: { fr: 'Texte du bouton de choix des fichiers.', en: 'Text of the file picker button.' },
    },
    help: {
      props: '—',
      description: { fr: 'Aide sous la zone de dépôt (après les règles).', en: 'Help below the drop zone (after the rules).' },
    },
    item: {
      props: '{ item: UploadItem }',
      description: { fr: 'Rendu d\'un fichier de la file.', en: 'Rendering of a queued file.' },
    },
  },
  examples: [
    { id: 'images', title: { fr: 'Images seulement, avec détails', en: 'Images only, with details' }, props: { kinds: ['image'], details: true } },
    { id: 'single', title: { fr: 'Un seul fichier', en: 'A single file' }, props: { multiple: false } },
    { id: 'visibility', title: { fr: 'Choix de la visibilité', en: 'Visibility choice' }, props: { chooseVisibility: true } },
  ],
})
