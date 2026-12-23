---
question: "Quels SDK et composants front sont disponibles ?"
order: 2
status: partial
keywords: ["sdk","javascript","typescript","vue","react","svelte","nuxt","nuxt image","next.js","nextjs","astro","composants","bibliothèque","playground"]
related:
  - label: "SDK et composants"
    href: "/reference/sdks/"
  - label: "Nuxt Image, Next.js et Astro"
    href: "/reference/image-components/"
  - label: "Intégration dans un framework"
    href: "/reference/framework-integration/"
  - label: "Playground"
    href: "https://playground.usesurgemedia.com/fr"
---
- `@surge-media/client` : un client JavaScript sans dépendance (API, URL d’images, file d’envoi), avec un fournisseur pour Nuxt Image, un chargeur pour Next.js et un service d’images pour Astro, pour garder le composant d’image de votre framework ;
- `@surge-media/vue` : des composants d’affichage (`SmImage`, `SmVideo`, `SmAudio`, `SmGallery`…), d’envoi (`SmUploader`) et de choix (`SmMediaBrowser`, `SmMediaPicker`, `SmMediaField`).

Les deux sont publiés sur npm (version 0.3) sous licence MIT. Pour les essayer sans rien installer, le [playground](https://playground.usesurgemedia.com/fr) montre chaque composant sur les médias de la démo, avec ses props, le code généré (Vue ou JavaScript sans framework) et des recettes. Les paquets React, Svelte et Nuxt sont prévus. Pour un autre langage, générez un client à partir du document OpenAPI.
