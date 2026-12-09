/**
 * Textes du playground en français (langue de référence). `en.ts` doit avoir exactement la même forme
 * (vérifié par le compilateur, puis par tests/i18n.test.ts pour les paramètres `{nom}`).
 */
export const fr = {
  app: {
    name: 'SurgeMedia',
    product: 'Playground',
    title: 'SurgeMedia Playground',
    description: 'Documentation interactive des composants front de SurgeMedia : images, vidéos, sons et envois, sur de vraies données.',
    versionBadge: 'v{version}',
    versionTitle: '@surge-media/vue {vue}, @surge-media/client {client}',
  },
  a11y: {
    skipToContent: 'Aller au contenu',
    pageLoaded: 'Page « {title} » chargée',
    externalLink: '(ouvre un autre site)',
  },
  header: {
    home: 'Accueil du playground',
    openMenu: 'Ouvrir le menu',
    closeMenu: 'Fermer le menu',
    menu: 'Menu',
    links: 'Liens du projet',
    docs: 'Documentation',
    demo: 'Démo',
    github: 'Code source sur GitHub',
  },
  locale: {
    label: 'Langue',
    fr: 'Français',
    en: 'English',
  },
  theme: {
    label: 'Thème',
    system: 'Thème du système',
    light: 'Thème clair',
    dark: 'Thème sombre',
  },
  nav: {
    label: 'Pages du playground',
    sections: {
      start: 'Démarrer',
      components: 'Composants',
      recipes: 'Recettes',
      soon: 'Bientôt',
    },
    items: {
      home: 'Accueil',
      images: 'Images',
      videos: 'Vidéos',
      audio: 'Audio',
      upload: 'Envoi',
      private: 'Médias privés',
      publishableKey: 'Clé publique seule',
      fallbacks: 'Replis et erreurs',
      browse: 'Parcourir et sélectionner',
      edit: 'Édition',
    },
    soonBadge: 'Bientôt',
  },
  footer: {
    libraries: 'Bibliothèques sous licence MIT. SurgeMedia est publié par Surge Up.',
    license: 'Licence',
    privacy: 'Confidentialité : aucun cookie, aucun traceur ; langue et thème restent dans votre navigateur.',
  },
  demo: {
    label: 'Démo publique',
    notice: 'Données de la démo publique de SurgeMedia, remises à zéro toutes les {hours} h. Prochaine remise à zéro à {time}.',
    noticeMinutes: 'Données de la démo publique de SurgeMedia, remises à zéro toutes les {minutes} min. Prochaine remise à zéro à {time}.',
    personalData: 'N\'envoyez aucune donnée personnelle.',
  },
  catalog: {
    loading: 'Chargement des médias…',
    empty: 'Aucun média de ce genre dans le projet.',
    error: 'Les médias n\'ont pas pu être chargés : {message}',
    unreachable: 'Le serveur ne répond pas. La démo redémarre toutes les 2 heures, pendant quelques secondes.',
    retryIn: 'Nouvel essai dans {seconds} s.',
    retry: 'Réessayer',
  },
  picker: {
    label: 'Média',
    title: 'Choisir un média',
    description: 'Les {kind} du projet connecté. Le choix s\'applique aussitôt.',
    search: 'Filtrer par nom',
    noMatch: 'Aucun média ne correspond à « {query} ».',
    dimensions: '{width} × {height} px',
    duration: '{duration}',
    close: 'Fermer',
    kinds: {
      image: 'images',
      video: 'vidéos',
      audio: 'sons',
    },
  },
  config: {
    missing: 'Configuration manquante : copiez apps/playground/.env.example en .env.local et complétez-le.',
    missingDemo: 'Configuration de la démo incomplète : renseignez SURGE_PROJECT_ID et SURGE_PUBLISHABLE_KEY dans apps/playground/.env.demo.',
  },
  home: {
    eyebrow: 'Composants front',
    title: 'Des médias rapides, accessibles et prêts pour la production',
    titleAccent: 'en quelques lignes',
    intro: 'Essayez les composants de @surge-media/vue et le client @surge-media/client sur de vraies données : images responsives, vidéos, sons et envois de fichiers.',
    start: 'Commencer par les images',
    docs: 'Lire la documentation',
    install: 'Installation',
    installHint: 'Le client est installé avec le paquet Vue.',
    sectionsTitle: 'Par genre de média',
    cards: {
      images: 'srcset, recadrage par le serveur autour du point d\'intérêt, AVIF et WebP.',
      videos: 'Lecteur natif, affiche, sous-titres, streaming adaptatif HLS.',
      audio: 'Pochette et transcription synchronisée, cliquable ligne par ligne.',
      upload: 'Glisser-déposer, contrôles avant envoi, progression, affiche capturée.',
    },
    project: 'Projet : politique « {policy} », formats {formats}, {max} px au plus.',
    projectPending: 'Lecture du projet…',
  },
  notFound: {
    title: 'Page introuvable',
    text: 'Cette page n\'existe pas ou a changé d\'adresse.',
    back: 'Retour à l\'accueil',
  },
  pages: {
    images: {
      title: 'Images',
      description: 'SmImage, SmPicture et SmThumbnail : srcset, recadrage par le serveur, point d\'intérêt et préréglages.',
    },
    videos: {
      title: 'Vidéos',
      description: 'SmVideo : lecteur natif, affiche, sous-titres, chargement différé et vidéo d\'ambiance.',
    },
    audio: {
      title: 'Audio',
      description: 'SmAudio : lecteur natif avec pochette et transcription synchronisée.',
    },
    upload: {
      title: 'Envoi',
      description: 'SmUploader : envoi d\'images, de vidéos et de sons avec des jetons délégués.',
    },
    private: {
      title: 'Médias privés',
      description: 'Images privées servies par des URL signées, renouvelées par le client.',
    },
    publishableKey: {
      title: 'Clé publique seule',
      description: 'Médias publics lus avec la clé publique du projet, sans serveur.',
    },
    fallbacks: {
      title: 'Replis et erreurs',
      description: 'Ce que montrent les composants quand un fichier manque ou qu\'une vidéo est en préparation.',
    },
  },
  scenarios: {
    error: 'Erreur : {message}',
    demos: {
      fluid: 'Image fluide (srcset en largeurs)',
      fixed: 'Taille fixe de 320 px (densités 1x, 2x, 3x)',
      aspect: 'Rapport 16/9 recadré par le serveur sur le point d\'intérêt',
      cover: 'Cadre carré rempli, recadré par le navigateur',
      picture: '<picture> : AVIF, WebP, JPEG ; carré sous 640 px',
      preset: 'Préréglage « preview »',
      thumbnails: 'Vignettes',
      video: 'Lecteur natif (sources, affiche, sous-titres)',
      lazy: 'Chargement différé',
      ambient: 'Vidéo d\'ambiance (muette, en boucle, bouton pause)',
      audio: 'Lecteur natif avec pochette et transcription synchronisée',
      audioPlain: 'SmMedia : son sans pochette ni transcription',
      private: 'Image privée (URL signées, jeton délégué)',
      public: 'Médias publics lus avec la clé publique',
      brokenDerived: 'Dérivé introuvable : repli sur l\'original',
      broken: 'Dérivé et original introuvables : état d\'erreur',
      pending: 'Vidéo en préparation, sans source lisible',
      failed: 'Traitement de la vidéo interrompu',
      upload: 'Envoi direct, visibilité au choix',
      uploadDetails: 'Images avec titre et texte alternatif',
      uploaded: 'Médias envoyés',
    },
  },
} as const

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> }

/** Forme commune à toutes les langues. */
export type Messages = Widen<typeof fr>
