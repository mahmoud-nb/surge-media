---
question: "Comment servir des images responsives ?"
order: 3
status: available
keywords: ["responsive","srcset","picture","avif","webp","point d’intérêt","recadrage"]
related:
  - label: "Transformations d’images"
    href: "/reference/image-transformations/"
  - label: "Nuxt Image, Next.js et Astro"
    href: "/reference/image-components/"
---
Chaque média renvoie un modèle d’URL, `urlTemplate`, que vous complétez pour chaque taille et chaque format :

```text
/m/k7d2m9qz/v3/w_800,h_450/chaussure.avif
/m/k7d2m9qz/v3/card/chaussure.webp
```

Les recadrages se centrent sur le point d’intérêt choisi par l’équipe éditoriale. Le composant `SmPicture` produit les sources AVIF et WebP, le `srcset` et le repli JPEG. Avec Nuxt Image, Next.js ou Astro, gardez leur composant d’image : le client propose pour eux un fournisseur, un chargeur et un service d’images.
