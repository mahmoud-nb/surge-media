---
title: SDK et composants
description: '@surge-media/vue et @surge-media/client : images responsives, vidéos, sons et accès à l’API pour Vue 3 et Nuxt, intégrations d’images pour Nuxt Image, Next.js et Astro, sous licence MIT. L’API REST fonctionne avec tous les langages.'
---

SurgeMedia est conçu « API d’abord » : tout ce que l’administration fait avec les médias, votre code peut le faire avec l’API REST v1. Les paquets front-end officiels ramènent à quelques lignes les intégrations les plus courantes (images responsives, vidéos, sons, envois, sélecteurs).

## Paquets

| Paquet | Pour | Licence | État |
| --- | --- | --- | --- |
| `@surge-media/core` | Serveur : administration, API REST, diffusion, traitements | BUSL-1.1 | **Disponible** |
| `@surge-media/client` | Tout environnement JavaScript : navigateur, Node.js, edge ; intégrations d’images pour Nuxt Image, Next.js et Astro | MIT | **Disponible** (0.3) |
| `@surge-media/vue` | Vue 3.5+, Nuxt compris | MIT | **Disponible** (0.3) |
| `@surge-media/nuxt` | Module Nuxt (auto-imports, route des jetons) | MIT | Plus tard (Nuxt fonctionne dès aujourd’hui avec `@surge-media/vue`) |
| `@surge-media/react` | React, Next.js | MIT | Prévu. `next/image` fonctionne déjà avec le [chargeur](../image-components/#nextjs) du client |
| `@surge-media/svelte` | Svelte, SvelteKit | MIT | Prévu |

Les composants d’affichage, d’envoi et de choix (galerie, navigateur, sélecteur, champ de formulaire) sont disponibles ; l’édition (point d’intérêt, recadrage, image d’affiche, sous-titres) viendra dans une prochaine version. Suivez les versions du [dépôt GitHub](https://github.com/mahmoud-nb/surge-media) pour être averti.

Vous utilisez déjà `<NuxtImg>`, `next/image` ou `<Image>` d’Astro ? Gardez-les : [Nuxt Image, Next.js et Astro](../image-components/) explique comment y brancher SurgeMedia.

Pour essayer chaque composant sur de vrais médias avant d’installer quoi que ce soit, ouvrez le [playground](https://playground.usesurgemedia.com/fr) : props modifiables en direct, code généré pour Vue et pour JavaScript sans framework, recettes et générateur d’URL d’images.

## @surge-media/vue

### Installation

```bash
npm install @surge-media/vue
```

`@surge-media/client` est installé avec lui. Vue 3.5 ou plus récent est requis.

### Mise en place

Déclarez le plugin une fois, avec l’adresse de votre instance, l’identifiant du projet et un identifiant d’accès :

```ts
// main.ts
import { createSurgeMedia } from '@surge-media/vue'
import '@surge-media/vue/style.css' // thème facultatif

app.use(createSurgeMedia({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
  // Français par défaut ; une ref suit la langue de l'application.
  locale: 'fr',
}))
```

| Identifiant | À utiliser pour |
| --- | --- |
| Aucun | Afficher des objets `Media` déjà lus par votre back-end (médias publics, ou privés avec leurs URL signées). |
| Clé publique (`publishableKey`) | Sites publics : médias publics, liste si le projet l’active. Limitée aux origines autorisées du projet. |
| Jetons délégués (`getToken`) | Utilisateurs connectés : médias privés, envois, puis édition. Votre back-end émet des jetons de courte durée avec sa clé secrète ; le client les renouvelle avant leur échéance. Incluez `project:read` dans leurs portées. |

**Ne placez jamais une clé secrète ou un jeton personnel dans un navigateur** : le client les refuse et l’API les rejette (`SECRET_IN_BROWSER`).

### Composants

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmAudio, SmImage, SmPicture, SmVideo } from '@surge-media/vue'

defineProps<{ hero: Media; gallery: Media[]; trailer: Media; episode: Media }>()
</script>

<template>
  <!-- Image fluide : srcset avec la largeur réelle de chaque fichier -->
  <SmImage :media="hero" sizes="(min-width: 960px) 50vw, 100vw" priority />

  <!-- Taille fixe, recadrage 16:9 sur le point d'intérêt : 1x, 2x, 3x -->
  <SmImage
    v-for="item in gallery" :key="item.id"
    :media="item" :width="320" aspect="16/9"
  />

  <!-- AVIF, WebP et JPEG ; recadrage carré sur petit écran -->
  <SmPicture
    :media="hero"
    :sources="[{ media: '(max-width: 640px)', aspect: 1 }]"
  />

  <!-- Lecteur natif : sources AV1 ou H.264, affiche, sous-titres -->
  <SmVideo :media="trailer" />

  <!-- Lecteur natif avec la pochette et une transcription synchronisée -->
  <SmAudio :media="episode" />
</template>
```

| Composant | Rôle |
| --- | --- |
| `SmImage` | `<img>` avec un `srcset` en largeurs (ou en densités avec une `width` fixe), `width` / `height` toujours posés (aucun décalage au chargement), recadrage serveur autour du point d’intérêt (`aspect`, `fit`), préréglages (`preset`, `presets`), `loading`, `fetchpriority` ou `priority`, `objectFit` pour remplir un cadre. Texte alternatif tiré de `alt` ou du média ; `decorative` pour une image purement décorative. |
| `SmPicture` | `<picture>` avec une `<source>` par format activé sur le serveur (AVIF, WebP) et un repli JPEG ; direction artistique par `sources` (un cadrage par media query). |
| `SmVideo` | Le lecteur natif du navigateur avec les `sources` de lecture du serveur, une affiche dimensionnée, les pistes de texte, le chargement différé (`lazy`). Aucune lecture automatique : `ambient` passe une vidéo muette en boucle avec un bouton pause. Pendant que le serveur prépare une vidéo, affiche son état et un lien vers l’original. Streaming adaptatif (HLS) quand le serveur en a produit un : natif dans Safari, iOS, Android, Chrome et Edge, hls.js chargé à la demande ailleurs (`streaming` : `auto`, `native`, `hlsjs` ou `off`). |
| `SmAudio` | Le lecteur natif du navigateur avec les sources du serveur et la pochette à côté. Jamais de lecture automatique ni de boucle. Transcription synchronisée sous le lecteur, tirée des pistes `captions` et `subtitles` : chaque réplique est un bouton qui place la lecture à son début, la réplique en cours est mise en évidence, choix de la piste quand il y en a plusieurs et lien pour télécharger le fichier `.vtt`. Pendant que le serveur convertit un format que les navigateurs ne lisent pas (AIFF, WMA…), il affiche l’état du traitement, puis le lecteur dès que la version AAC est prête. Options : `transcript`, `cover`, `preload` (`metadata` par défaut), `watch`. |
| `SmMedia` | Choisit `SmImage`, `SmVideo` ou `SmAudio` selon le genre du média. |
| `SmThumbnail` | Vignette carrée recadrée autour du point d’intérêt ; pour une vidéo ou un son, l’affiche ou la pochette (sinon une icône), une pastille et la durée ; pastille d’état du traitement. Options : `size`, `fluid` pour remplir la largeur d’une grille, `fit` (`cover` par défaut, `contain` pour montrer l’image entière). |
| `SmGallery` | Grille régulière de vignettes avec visionneuse, à partir de vos médias ou d’une liste lue page par page (voir [Galerie](#galerie)). |
| `SmLightbox` | Visionneuse plein écran, un média à la fois : image adaptée à l’écran, vidéo ou son. Boutons, flèches du clavier, glissement du doigt, touche Échap. `SmGallery` l’utilise déjà. |
| `SmMediaBrowser` | Navigateur de médias : dossiers, recherche, filtres, grille ou liste, et choix d’un ou plusieurs médias (voir [Navigateur de médias](#navigateur-de-médias)). |
| `SmMediaPicker` | Sélecteur dans une fenêtre ou dans la page (`inline`), avec un onglet d’envoi si le jeton le permet (voir [Sélecteur et champ de formulaire](#sélecteur-et-champ-de-formulaire)). |
| `SmMediaField` | Champ de formulaire : médias choisis, ordre, retrait, et `SmMediaPicker` pour en ajouter. |
| `SmFolderBreadcrumb`, `SmFolderActions` | Chemin du dossier affiché, et création, renommage, déplacement et suppression de dossiers. `SmMediaBrowser` les utilise déjà. |
| `SmProcessingStatus` | État du traitement d’une vidéo ou d’un son, avec barre de progression et annonces polies pour les lecteurs d’écran. |
| `SmUploader` | Envoi d’images, de vidéos et de sons avec des jetons délégués : champ de fichier natif, dépôt, collage, contrôle avant l’envoi, progression, annulation, nouvel essai, capture de l’affiche (voir [Envoyer des fichiers](#envoyer-des-fichiers)). |

Les composants respectent la politique de transformation du projet : en **préréglages seulement**, ils construisent leur `srcset` à partir des préréglages ; en **signées seulement**, également à partir des préréglages, sauf pour un média privé (ses URL sont déjà signées). Si un dérivé ne se charge pas, l’image se replie sur le fichier original, puis sur son texte alternatif.

### Galerie

Depuis la version 0.5.0, `SmGallery` montre une grille de vignettes qui s’ouvrent dans une visionneuse :

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmGallery } from '@surge-media/vue'

defineProps<{ photos: Media[] }>()
</script>

<template>
  <!-- Médias lus par votre serveur : présents dans le HTML, sans clé -->
  <SmGallery :media="photos" label="Photos du projet" captions />

  <!-- Ou liste lue par le navigateur, page par page -->
  <SmGallery :query="{ kind: 'image', tags: ['portfolio'] }" :page-size="12" />
</template>
```

- **`media`** (recommandé) : des médias lus par votre serveur. La page arrive complète, sans clé ni liste publique à activer.
- **`query`** : les filtres d’une liste lue dans le navigateur (`kind`, `folder`, `tags`, `sort`…), avec un bouton « Afficher plus de médias » et `pageSize` médias par page. Avec une clé publique, la liste publique du projet doit être activée ; un jeton délégué donne ses propres droits.
- `size` est la largeur minimale d’une colonne (240 px par défaut) : les colonnes s’élargissent pour remplir la ligne. `fit="contain"` montre les images entières, `captions` écrit le titre sous chaque vignette, `label` nomme la liste pour les lecteurs d’écran.
- `:lightbox="false"` n’ouvre rien : écoutez alors `@open="(media, index) => …"` pour ouvrir votre propre page.
- L’emplacement `empty` remplace le texte affiché quand il n’y a aucun média.

La visionneuse ne charge qu’un média à la fois et prépare les images voisines, sauf quand le visiteur économise ses données. Les flèches passent d’un média à l’autre, sauf dans un lecteur, où elles déplacent la lecture. À la fermeture, le focus revient sur la vignette du dernier média vu. Vous pouvez aussi l’utiliser seule :

```vue
<SmLightbox v-model:open="open" v-model:index="index" :media="photos" />
```

Pour une grille à votre image, `useMediaList({ query, pageSize })` donne la même liste réactive : `items`, `total`, `hasMore`, `loadMore()`, `setFilters()`, `error` et `retry()`. Un exemple complet avec rendu serveur se trouve dans [`apps/examples/nuxt`](https://github.com/mahmoud-nb/surge-media/tree/main/apps/examples/nuxt).

### Navigateur de médias

Depuis la version 0.5.0, `SmMediaBrowser` permet de parcourir les médias d’un projet et d’en choisir :

```vue
<script setup lang="ts">
import { SmMediaBrowser } from '@surge-media/vue'
import { ref } from 'vue'

// Identifiants choisis, dans l'ordre du choix
const selected = ref<string[]>([])
</script>

<template>
  <SmMediaBrowser v-model="selected" selection="multiple" :max="5" preview />
</template>
```

- **`selection`** vaut `none` (par défaut), `single` (`v-model` est un identifiant ou `null`) ou `multiple` (une liste d’identifiants). Avec `max`, un choix de trop est refusé, avec l’explication. L’événement `change` donne les médias choisis.
- **`query`** impose des filtres que l’utilisateur ne peut que restreindre ; `query.folder` est le dossier de départ. `v-model:filters` donne les filtres de l’utilisateur, à garder dans l’adresse de la page par exemple.
- **`controls`** choisit les réglages montrés parmi `search`, `kind`, `visibility`, `tags`, `sort` et `layout`. La recherche couvre le dossier affiché et ses sous-dossiers ; les autres filtres, seulement le dossier affiché.
- `preview` ajoute un bouton « Voir en grand ». `folderActions` ajoute la gestion des dossiers, si le jeton a la portée `media:write`. Supprimer un dossier déplace son contenu dans le dossier parent : aucun média n’est supprimé.
- `:selection-bar="false"` retire la barre du choix, si votre page le montre déjà. `add(media)`, sur la référence du composant, met en tête de liste un média que vous venez d’envoyer, et le choisit.
- Les emplacements `item`, `toolbar` et `empty` remplacent le contenu d’un média, complètent la barre du haut et remplacent le message d’une liste vide.

Le composant ne montre que ce que l’identifiant permet : avec une clé publique, la liste publique du projet, sans dossiers ; avec un jeton délégué, les dossiers et les médias privés aussi.

:::caution[Limitez le jeton, pas seulement l’affichage]
`query.folder` ne change que l’affichage. Un jeton `media:read` lit tous les médias du projet, privés compris. Si chaque client de votre application a son dossier, émettez le jeton avec `folderId` : le serveur le limite alors à ce dossier et à ses sous-dossiers.
:::

Choisir n’est pas regarder : les médias parcourus ici ne comptent pas dans les statistiques de vues. Pour votre propre interface, `useFolders()` donne l’arbre des dossiers et leurs actions, et `useMediaSelection({ multiple, max, ids })` la sélection.

### Sélecteur et champ de formulaire

Depuis la version 0.5.0, `SmMediaPicker` ouvre le navigateur de médias dans une fenêtre, et `SmMediaField` en fait un champ de formulaire :

```vue
<!-- Champ : identifiants dans v-model, et champs masqués « photos » pour un formulaire HTML -->
<SmMediaField v-model="photos" name="photos" label="Photos" multiple :max="5" />

<!-- Fenêtre ouverte par votre propre bouton -->
<SmMediaPicker v-model="cover" v-model:open="open" :accept="['image']" />
```

- Les deux partagent `multiple`, `max`, `accept` (genres), `query`, `upload`, `controls`, `folders`, `folderActions` et `preview`. `v-model` est un identifiant ou `null`, ou la liste des identifiants avec `multiple`.
- Un seul média : un clic le choisit et ferme la fenêtre. Plusieurs : rien ne change avant « Ajouter » ou « Valider », et Annuler ou la touche Échap gardent l’ancien choix. L’événement `select` du sélecteur et `change` du champ donnent les médias choisis.
- L’onglet « Envoyer » demande la portée `media:upload`. Les fichiers vont dans le dossier affiché, puis rejoignent le choix ; l’emplacement `upload` remplace le formulaire d’envoi. Fermer pendant un envoi prévient d’abord.
- `SmMediaField` ajoute `label` (obligatoire), `help`, `error`, `required`, `disabled`, `name` et la méthode `focus()`. La validation reste à votre application. Un média supprimé reste dans la valeur, signalé, jusqu’à ce que l’utilisateur le retire.

Le guide [Choisir et montrer des médias](../../guides/choosing-media/) détaille le formulaire, l’affichage du choix et l’organisation d’un dossier par client.

### Aperçus pendant le chargement

Depuis SurgeMedia 0.3.0, chaque image est accompagnée d’un aperçu calculé par le serveur : sa couleur moyenne et une [ThumbHash](https://evanw.github.io/thumbhash/), un aperçu flou d’une trentaine de caractères. Les composants l’affichent en fond pendant le chargement du fichier, puis le retirent dès que l’image est affichée.

```vue
<!-- Couleur moyenne (par défaut) : une trentaine d'octets de HTML -->
<SmImage :media="hero" sizes="100vw" />

<!-- Aperçu flou : 4 à 6 Kio de HTML par image -->
<SmImage :media="hero" sizes="100vw" placeholder="thumbhash" />
```

- `placeholder` vaut `color` (par défaut), `thumbhash` ou `none`, sur `SmImage`, `SmPicture`, `SmThumbnail`, `SmAudio` (pochette) et `SmVideo` (image d’affiche, jusqu’au lancement de la lecture). Réglez-le pour toute l’application avec `createSurgeMedia({ defaults: { placeholder: 'thumbhash' } })`.
- Une image transparente n’a jamais de couleur, et le fond n’apparaît jamais derrière le texte alternatif d’une image qui n’a pas pu se charger.
- Le fond est posé dès le rendu serveur, donc présent au premier affichage, et retiré une fois l’image chargée, y compris quand elle l’a été avant l’hydratation.
- Les médias envoyés avant la 0.3.0 reçoivent leur aperçu en tâche de fond après la mise à jour ; d’ici là, l’API renvoie `placeholder: null` et rien n’est affiché.

### Vues et lectures

Depuis SurgeMedia 0.4.0, les composants peuvent dire au serveur quels médias ont vraiment été vus, ce que les requêtes seules ne permettent pas (un CDN répond à la plupart d’entre elles). L’option est désactivée par défaut :

```ts
app.use(createSurgeMedia({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
  analytics: true, // ou { sampleRate: 0.25, views: true, playback: true, respectPrivacySignals: true }
}))
```

- Une **vue** est comptée quand `SmImage`, `SmPicture`, `SmThumbnail`, `SmVideo` ou `SmAudio` reste visible au moins à moitié pendant 1 seconde, une fois par élément et par page. Pour les vidéos et les sons, les composants envoient aussi la première **lecture**, les repères de 25 %, 50 % et 75 %, la fin, le **temps de lecture** et les erreurs de lecture (une vidéo `ambient` n’envoie que des vues).
- Les événements partent par lots toutes les 10 secondes, quand la page passe en arrière-plan et quand elle se ferme (`sendBeacon`), vers `POST /api/v1/projects/{projectId}/events`, avec la clé publique ou le jeton délégué du plugin. L’origine de votre site doit être autorisée dans le projet.
- Rien n’est envoyé tant que le projet n’a pas confirmé qu’il accepte le signal (`componentSignal`) : l’administrateur peut le refuser pour l’installation ou pour chaque projet. Rien n’est mesuré quand le navigateur envoie Global Privacy Control (`respectPrivacySignals: false` pour l’ignorer).
- Ni cookie ni stockage dans le navigateur : la file reste en mémoire. `sampleRate` (de 0,01 à 1) ne mesure qu’une partie des pages ; le serveur rapporte les compteurs à l’ensemble.
- Les vues et les lectures apparaissent dans les [statistiques](../../guides/statistics/) du projet, dans l’administration, et dans l’API (`…/stats`, `sort=views` ou `plays`).

`useMedia(id)` charge un média dans le navigateur, renouvelle les URL signées d’un média privé avant leur échéance et suit le traitement d’une vidéo ou d’un son jusqu’à ce que le média soit prêt.

### Envoyer des fichiers

`SmUploader` envoie des images, des vidéos et des sons dans le projet avec des **jetons délégués** qui comprennent la portée `media:upload` (voir plus bas) :

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmUploader } from '@surge-media/vue'

function onUploaded(media: Media) {
  // Enregistrez media.id avec votre contenu
}
</script>

<template>
  <SmUploader :kinds="['image']" details @uploaded="onUploaded" />
</template>
```

- **Contrôle avant l’envoi** : types acceptés, taille maximale par type et envois restants viennent du jeton (`GET /me`) ; un fichier refusé est expliqué aussitôt, par exemple « Ce fichier est trop volumineux. Taille maximale : 25 Mo. ». Le serveur vérifie toujours le contenu.
- **File d’envoi** : deux envois à la fois, progression par fichier, annulation, nouvel essai ; nouvel essai automatique après un `429`, un `503` ou une erreur réseau, 3 fois au plus.
- **Vidéos** : une image d’affiche est capturée dans le navigateur pendant l’envoi, puis jointe à la vidéo. Un son n’a pas besoin de capture : le serveur prend la pochette intégrée au fichier.
- **`details`** : le titre et le texte alternatif sont saisis avant l’envoi, car un jeton d’envoi ne peut pas modifier un média ensuite. Sans cette option, les fichiers partent dès qu’ils sont choisis.
- `visibility`, `chooseVisibility` et `folderId` décident où vont les fichiers, sauf si le jeton les impose ; `capture` (`user` ou `environment`) ouvre l’appareil photo sur mobile. Événements : `uploaded`, `error`, `done`.
- Accessible : un champ de fichier natif avec un bouton visible (le dépôt et le collage ne font que s’y ajouter), contraintes reliées au champ, une annonce par fichier terminé.

Votre back-end émet les jetons avec la **clé secrète** du projet, grâce à l’entrée serveur du client. Ajoutez `@surge-media/client` à vos dépendances, dans la même version que `@surge-media/vue` :

```ts
// server.ts — Node.js avec Express
import express from 'express'
import {
  createDelegatedToken,
  UPLOAD_SCOPES,
} from '@surge-media/client/server'

const app = express()

app.post('/api/surge-media/token', async (req, res) => {
  const user = req.user // votre propre authentification
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!,
    scopes: UPLOAD_SCOPES, // project:read, media:read, media:upload
    subject: String(user.id),
    origin: 'https://www.example.com',
    // Un dossier par client : folderId limite la lecture et l'envoi à ce dossier
    // folderId: user.mediaFolderId,
    // Facultatif : types, visibility, folderId
    upload: { maxFiles: 10, maxSize: 50 * 1024 * 1024 },
  }))
})
```

Le plugin reçoit alors ses jetons de cette route : `getToken: () => fetch('/api/surge-media/token', { method: 'POST' }).then(r => r.json())`. Avec `media:read`, un jeton lit tous les médias du projet, privés compris : si vos clients ne doivent pas voir les fichiers des autres, [limitez-le à un dossier](../../guides/security/#limiter-un-jeton-à-un-dossier). `@surge-media/client/server` refuse de s’exécuter dans un navigateur ; l’entrée principale ne l’importe jamais. `maxFiles` compte par jeton : un jeton renouvelé repart de zéro, gardez donc un éventuel quota par utilisateur dans votre application.

Depuis un autre langage, appelez directement l’API :

```bash
curl -X POST \
  "https://media.example.com/api/v1/projects/cm…/delegated-tokens" \
  -H "Authorization: Bearer $SURGE_MEDIA_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"scopes":["project:read","media:read","media:upload"]}'
```

### Thème et langues

- `@surge-media/vue/style.css`, le thème du client (`@surge-media/client/style.css`) repris tel quel, est facultatif : sans lui, tailles, rapports et textes réservés aux lecteurs d’écran restent corrects. Il définit des jetons `--sm-*` (`--sm-color-primary`, `--sm-color-surface`, `--sm-radius`…) en clair et en sombre. Le thème sombre suit la préférence du système, sauf si un ancêtre porte `.light` ou `[data-theme="light"]` ; il s’applique aussi dès qu’un ancêtre porte `.dark` ou `[data-theme="dark"]`. Tout est rangé dans la couche CSS `surge-media` : vos styles l’emportent toujours. Avec Tailwind CSS 4, [déclarez l’ordre des couches](../../guides/choosing-media/#thème-et-tailwind-css), sinon sa feuille de remise à zéro l’emporte aussi.
- Le français (par défaut) et l’anglais sont intégrés. Passez `locale` (chaîne ou ref) et surchargez ou ajoutez des textes avec `messages: { fr: { video: { download: 'Télécharger' } } }`.
- Les composants visent le niveau WCAG 2.2 AA : éléments natifs, accès au clavier, aucune lecture automatique, contrastes vérifiés dans les deux thèmes.

## @surge-media/client

La couche sans framework sur laquelle reposent les composants. Utilisez-la directement en JavaScript, sur un serveur ou dans un autre framework :

```ts
import {
  createSurgeClient,
  srcsetAttribute,
  widthCandidates,
} from '@surge-media/client'

const client = createSurgeClient({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
})

const { items } = await client.media.list({ kind: 'image', limit: 12 })
// Filtre par slugs d'étiquettes : au moins une par défaut, ou toutes avec tagMatch: 'all'
const heroes = await client.media.list({ tags: ['hero', 'ete'], tagMatch: 'all' })
// Politique de transformation, formats activés, taille maximale
const project = await client.project()

const srcset = srcsetAttribute(widthCandidates(items[0], {
  widths: [480, 960, 1440],
  format: 'avif',
  maxDimension: project.transformMaxDimension,
}))
```

Il gère la revalidation par ETag, le renouvellement des jetons délégués et les erreurs traduites (`SurgeApiError`), et construit les URL de transformation sous forme canonique (exactement celle qu’attend le serveur, donc sans redirection). `imageSourceSet()` calcule tous les attributs d’une image (`src`, `srcset`, `sizes`, `width`, `height`) d’après la politique du projet, et `imageSource()` les tire des propriétés d’un composant et des réglages du projet : c’est le cœur de tout composant d’image.

Avec `createSurgeClient({ …, analytics: true })`, `client.analytics` mesure les [vues et lectures](#vues-et-lectures) de vos propres éléments : `observeView(element, mediaId)`, `trackPlayback(videoOrAudio, mediaId)` et `record(event)` renvoient chacune une fonction qui arrête la mesure, et `flush()` envoie la file tout de suite.

Pour l’envoi, `client.media.upload()` envoie un fichier (avec sa progression dans un navigateur), `client.uploadRules()` lit les règles du jeton, `checkFile()` et `acceptAttribute()` les appliquent, et `createUploadQueue()` est la file sans framework sur laquelle repose `SmUploader`. Sur votre serveur, `@surge-media/client/server` émet les jetons délégués et vérifie les [webhooks](../../guides/webhooks/) (`verifyWebhook()`).

Pour écrire votre propre médiathèque ou votre propre sélecteur (depuis la version 0.5.0) :

- `client.folders` liste, crée, renomme, déplace et supprime des dossiers ; `buildFolderTree()`, `folderPath()` et `folderMoveTargets()` en tirent l’arbre, le fil d’Ariane et les déplacements possibles.
- `createMediaList()` gère une liste paginée : filtres imposés par votre application et filtres de l’utilisateur, recherche envoyée à la fin de la frappe, page suivante, erreur à réessayer, ajout ou retrait d’un média sans tout relire.
- `createMediaSelection()` garde les médias choisis dans l’ordre, avec un maximum. Elle ne retire jamais seule un identifiant : un média supprimé est signalé `missing`.

Les deux publient leur état avec `subscribe()`. Tant qu’un abonné écoute, elles relisent les URL signées avant leur échéance et suivent la préparation des vidéos et des sons. `media.list({ kind: ['image', 'video'] })` demande plusieurs genres à la fois ; un serveur antérieur à la 0.5.0 répond `400`.

La logique des composants est elle aussi dans le client, commune à toutes les librairies : réglages d’affichage du projet (`displaySettings()`), texte alternatif et repli d’une image (`resolveAltText()`, `nextImageStage()`), balises `<source>` d’un `<picture>` (`pictureSources()`), affiche, messages et nouvel essai d’une vidéo (`videoPoster()`, `heldVideoDelay()`), sources, pochette et transcription d’un son (`audioSources()`, `audioCoverSource()`, `bindTranscript()`), état du traitement, affichage de l’envoi, textes en français et en anglais (`createTranslate()`), icônes (`ICONS`) et styles en ligne (`cssText()` pour les frameworks à styles en texte). Le thème aussi : `@surge-media/client/style.css` (classes `sm-*`, jetons `--sm-*`). `@surge-media/vue` n’y ajoute que le rendu et la réactivité.

Le client branche aussi SurgeMedia sur les composants d’image de [Nuxt Image, Next.js et Astro](../image-components/), et décode les aperçus de chargement (`placeholderColor()`, `placeholderDataUrl()`, `placeholderStyle()`).

Pas encore de paquet pour votre framework (Angular, SolidJS, Qwik…) ? [Créez une intégration pour un framework](../framework-integration/) au-dessus du client et de son thème, comme le sont les paquets officiels.

## Tous les langages

L’API est décrite par un document **OpenAPI 3.1** servi par votre instance sur `/api/v1/openapi.json` (`?lang=fr` ou `en`). Générez un client typé avec l’outil de votre choix, par exemple en TypeScript :

```bash
npx openapi-typescript https://media.example.com/api/v1/openapi.json \
  -o surge-media.d.ts
```

Les URL d’images ne demandent aucun SDK : remplacez `{transform}` et `{format}` dans le `urlTemplate` d’un média (voir [Transformations d’images](../image-transformations/)).

## Nuxt

Si votre projet Nuxt utilise déjà `<NuxtImg>` de Nuxt Image, vous pouvez aussi le garder avec le [fournisseur SurgeMedia](../image-components/#nuxt-image), pour les images seulement.

`@surge-media/vue` fonctionne dans Nuxt (avec Vue 3.5 ou plus récent) et avec son rendu serveur : un plugin Nuxt s’exécute une fois par requête côté serveur, exactement ce dont la librairie a besoin (un jeton délégué appartient à un seul visiteur). Un module `@surge-media/nuxt` dédié pourra venir plus tard ; rien de ce qui suit ne devra changer.

### 1. Installer et configurer

```bash
npm install @surge-media/vue
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  css: ['@surge-media/vue/style.css'], // thème facultatif
  runtimeConfig: {
    SurgeMedia: {
      // NUXT_SURGE_MEDIA_SECRET_KEY — serveur seulement (étape 3)
      secretKey: '',
    },
    public: {
      SurgeMedia: {
        baseUrl: '', // NUXT_PUBLIC_SURGE_MEDIA_BASE_URL
        projectId: '', // NUXT_PUBLIC_SURGE_MEDIA_PROJECT_ID
        publishableKey: '', // NUXT_PUBLIC_SURGE_MEDIA_PUBLISHABLE_KEY
      },
    },
  },
})
```

Renseignez ces variables (`NUXT_PUBLIC_SURGE_MEDIA_BASE_URL` : l’adresse de votre instance, par exemple `https://media.example.com`), puis ajoutez l’origine de votre site (`https://www.example.com`) aux origines autorisées du projet, dans l’administration de SurgeMedia.

### 2. Créer `plugins/surge-media.ts`

```ts
// plugins/surge-media.ts
import {
  createSurgeMedia,
  SmAudio,
  SmGallery,
  SmImage,
  SmMedia,
  SmMediaBrowser,
  SmPicture,
  SmThumbnail,
  SmUploader,
  SmVideo,
} from '@surge-media/vue'

export default defineNuxtPlugin((nuxtApp) => {
  const { SurgeMedia } = useRuntimeConfig().public

  nuxtApp.vueApp.use(createSurgeMedia({
    baseUrl: SurgeMedia.baseUrl,
    projectId: SurgeMedia.projectId,
    publishableKey: SurgeMedia.publishableKey,
    // Avec @nuxtjs/i18n : locale: nuxtApp.$i18n.locale
    locale: 'fr',
    // Préréglages seuls, transformations signées ou formats limités ?
    // Indiquez-le ici : le rendu serveur construit alors les bonnes URL.
    // defaults: { policy: 'presets', formats: ['webp', 'jpg'] },
  }))

  // Disponibles partout (pages et composants), sans import.
  const components = {
    SmImage, SmPicture, SmVideo, SmAudio, SmMedia, SmThumbnail,
    SmGallery, SmMediaBrowser, SmUploader,
  }
  for (const [name, component] of Object.entries(components)) {
    nuxtApp.vueApp.component(name, component)
  }
})
```

Utilisez ensuite les composants partout, avec des médias lus côté serveur pour que la page soit rendue complète :

```vue
<!-- pages/index.vue -->
<script setup lang="ts">
const config = useRuntimeConfig().public.SurgeMedia
const { data: hero } = await useFetch(
  `${config.baseUrl}/api/v1/projects/${config.projectId}/media/cm…`,
  { headers: { Authorization: `Bearer ${config.publishableKey}` } },
)
</script>

<template>
  <SmImage v-if="hero" :media="hero" sizes="100vw" priority />
</template>
```

### 3. Médias privés et envois : jetons délégués (facultatif)

Pour montrer des médias privés aux visiteurs connectés ou les laisser envoyer des fichiers, laissez votre serveur Nuxt émettre des jetons délégués avec la **clé secrète** du projet, qui ne quitte jamais le serveur. Ajoutez `@surge-media/client` (même version que `@surge-media/vue`) pour son entrée serveur :

```ts
// server/api/surge-media/token.post.ts
import {
  createDelegatedToken,
  UPLOAD_SCOPES,
} from '@surge-media/client/server'

export default defineEventHandler(async (event) => {
  // Votre propre authentification : seuls les visiteurs connectés
  // reçoivent un jeton (requireUserSession vient de nuxt-auth-utils).
  const { user } = await requireUserSession(event)
  const config = useRuntimeConfig(event)
  const { baseUrl, projectId } = config.public.SurgeMedia

  // Renvoie { token, expiresAt, scopes } : accepté tel quel.
  return createDelegatedToken({
    baseUrl,
    projectId,
    secretKey: config.SurgeMedia.secretKey,
    // DISPLAY_SCOPES pour les médias privés sans envoi
    scopes: UPLOAD_SCOPES,
    subject: String(user.id),
  })
})
```

Dans le plugin, remplacez `publishableKey` par `getToken` :

```ts
// plugins/surge-media.ts
// Transmet les cookies du visiteur pendant le rendu serveur
const requestFetch = useRequestFetch()

nuxtApp.vueApp.use(createSurgeMedia({
  baseUrl: SurgeMedia.baseUrl,
  projectId: SurgeMedia.projectId,
  getToken: () =>
    requestFetch('/api/surge-media/token', { method: 'POST' }),
}))
```

Le client demande un jeton à la première utilisation et le renouvelle avant son échéance. Comme le plugin s’exécute pour chaque requête, deux visiteurs ne partagent jamais un jeton.

## Voir aussi

- [Playground](https://playground.usesurgemedia.com/fr)
- [Nuxt Image, Next.js et Astro](../image-components/)
- [Architecture et API](../../guides/architecture/)
- [Sécurité et contrôle d’accès](../../guides/security/)
- [Transformations d’images](../image-transformations/)
- [Créer une intégration pour un framework](../framework-integration/)
