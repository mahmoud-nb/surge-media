---
question: "Quels SDK et composants front sont disponibles ?"
order: 2
status: partial
keywords: ["sdk","javascript","typescript","vue","react","svelte","nuxt","composants","bibliothèque","playground"]
related:
  - label: "SDK et composants"
    href: "/reference/sdks/"
  - label: "Intégration dans un framework"
    href: "/reference/framework-integration/"
  - label: "Playground"
    href: "https://playground.usesurgemedia.com/fr"
---
- `@surge-media/client` : un client JavaScript sans dépendance (API, URL d’images, file d’envoi) ;
- `@surge-media/vue` : des composants d’affichage et d’envoi (`SmImage`, `SmPicture`, `SmVideo`, `SmAudio`, `SmUploader`…).

Les deux sont publiés sur npm (version 0.2) sous licence MIT. Pour les essayer sans rien installer, le [playground](https://playground.usesurgemedia.com/fr) montre chaque composant sur les médias de la démo, avec ses props, le code généré (Vue ou JavaScript sans framework) et des recettes. Les paquets React, Svelte et Nuxt sont prévus. Pour un autre langage, générez un client à partir du document OpenAPI.
