---
question: "Mes utilisateurs peuvent-ils choisir des médias dans mon application ?"
order: 9
status: available
keywords: ["sélecteur","médiathèque","choisir","galerie","visionneuse","champ de formulaire","dossier","client","multi-tenant","jeton délégué","picker"]
related:
  - label: "Choisir et montrer des médias"
    href: "/guides/choosing-media/"
  - label: "Limiter un jeton à un dossier"
    href: "/guides/security/#limiter-un-jeton-à-un-dossier"
  - label: "Playground"
    href: "https://playground.usesurgemedia.com/fr/recipes/product-form"
---
Oui, depuis la version 0.5.0, avec les composants Vue. `SmMediaField` ajoute à un formulaire un champ qui montre les médias choisis et leur ordre ; `SmMediaPicker` ouvre la même fenêtre de choix depuis votre propre bouton, avec dossiers, recherche, filtres et envoi de fichiers. `SmGallery` affiche ensuite le résultat à vos visiteurs, avec une visionneuse plein écran.

Si chaque client de votre application doit rester chez lui, donnez-lui un dossier et émettez son jeton avec `folderId` : le serveur limite alors les listes, la recherche, les envois et les fichiers privés à ce dossier. Pour React et Svelte, les composants sont prévus ; le client JavaScript contient déjà la logique du parcours et du choix.
