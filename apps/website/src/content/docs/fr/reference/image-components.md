---
title: Nuxt Image, Next.js et Astro
description: Gardez le composant d’image de votre framework (NuxtImg, next/image, Image d’Astro) et laissez SurgeMedia produire chaque taille et chaque format, avec le point d’intérêt et des aperçus pendant le chargement.
---

Votre framework a déjà son composant d’image : `<NuxtImg>` et `<NuxtPicture>` avec Nuxt Image, `next/image` avec Next.js, `<Image>` et `<Picture>` avec Astro. Vous pouvez le garder. `@surge-media/client` fournit un **fournisseur** pour Nuxt Image, un **chargeur** pour Next.js et un **service d’images** pour Astro : le composant s’utilise comme d’habitude, et SurgeMedia produit chaque taille et chaque format à la demande.

| Framework | Entrée | Ce que vous configurez |
| --- | --- | --- |
| Nuxt Image 2 | `@surge-media/client/nuxt-image` | Un fournisseur dans `nuxt.config.ts` |
| Next.js 16 | `@surge-media/client/next` | Un chargeur personnalisé (`images.loaderFile`) |
| Astro 5 ou plus récent | `@surge-media/client/astro` | Un service d’images externe dans `astro.config.mjs` |

Ces entrées ne font que traduire les paramètres du composant en URL SurgeMedia : aucun appel réseau, aucun fichier généré par votre site, et rien n’est importé du framework à l’exécution. Elles fonctionnent pendant le rendu serveur, au build et dans le navigateur.

Avec Vue ou Nuxt, les [composants de `@surge-media/vue`](../sdks/) en font davantage (vidéos, sons, envois, direction artistique, repli sur l’original). Choisissez ces intégrations quand votre projet s’appuie déjà sur le composant d’image de son framework, ou pour React et Astro en attendant des composants officiels.

## Installation

```bash
npm install @surge-media/client
```

Le framework n’est pas une dépendance du client : c’est la copie de votre projet qui sert.

## Quelle source passer

Passez comme source de l’image le **`urlTemplate`** du média renvoyé par l’API (ou son `url`). L’intégration accepte aussi l’URL d’un dérivé, et un chemin commençant par `/m/` quand `baseURL` est réglé. Toute autre source (une image de votre site, un autre domaine) est rendue telle quelle, avec un avertissement clair en développement.

`surgeImage(media)` renvoie `src`, `width`, `height` et `alt` d’après un média de l’API, prêts à étaler sur le composant. Les dimensions viennent du média : le framework ne télécharge jamais l’image pour la mesurer, et la place est réservée avant le chargement (pas de décalage de mise en page).

```ts
import { createSurgeClient } from '@surge-media/client'

const surge = createSurgeClient({
  baseUrl: 'https://media.example.com',
  projectId: 'cm…',
  publishableKey: 'sm_pk_…',
})

const hero = await surge.media.get('cm…')
// surgeImage(hero) → { src, width: 1920, height: 1280, alt: 'Port à l’aube' }
```

## Nuxt Image

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@nuxt/image'],
  image: {
    provider: 'surgeMedia',
    providers: {
      surgeMedia: {
        provider: '@surge-media/client/nuxt-image',
        options: { baseURL: 'https://media.example.com' },
      },
    },
  },
})
```

```vue
<script setup lang="ts">
import { surgeImage, type Media } from '@surge-media/client'

defineProps<{ hero: Media, item: Media }>()
</script>

<template>
  <!-- Image fluide : un préfixe d’écran pour chaque taille -->
  <NuxtImg v-bind="surgeImage(hero)" sizes="sm:100vw md:50vw lg:640px" preload />

  <!-- Recadrage 240 × 240 autour du point d’intérêt -->
  <NuxtImg :src="item.urlTemplate ?? item.url" :alt="item.altText ?? ''"
    width="240" height="240" fit="cover" />

  <!-- AVIF et WebP, avec un repli JPEG -->
  <NuxtPicture v-bind="surgeImage(hero, { width: 480 })"
    format="avif,webp" sizes="sm:100vw md:480px" />
</template>
```

- `width`, `height`, `fit` (`cover`, `contain`, `fill`, `inside`, `outside`), `quality`, `format` et `background` sont traduits. SurgeMedia ajoute deux modificateurs : `gravity` (`:modifiers="{ gravity: 'attention' }"`) et `preset`. Les autres modificateurs n’ont pas d’équivalent et sont ignorés, avec un avertissement en développement.
- Donnez un préfixe d’écran à chaque valeur de `sizes` (`sm:100vw md:50vw`). Nuxt Image lit une valeur sans préfixe comme un écran de 1 px.
- `<NuxtPicture>` sans `sizes` prend tous les écrans de Nuxt Image, jusqu’à 1 536 px : réglez toujours `sizes`.
- Laissez les `screens` de Nuxt Image tels quels : ce sont aussi les points de rupture de `sizes`.

## Next.js

```ts
// image-loader.ts
'use client'
import { createSurgeLoader } from '@surge-media/client/next'

export default createSurgeLoader({
  baseURL: process.env.NEXT_PUBLIC_SURGE_MEDIA_URL,
})
```

```ts
// next.config.ts
import type { NextConfig } from 'next'

const config: NextConfig = {
  images: {
    loader: 'custom',
    loaderFile: './image-loader.ts',
    // L’échelle de largeurs du client : un dérivé SurgeMedia par largeur.
    deviceSizes: [640, 768, 1024, 1280, 1600, 1920, 2560],
    imageSizes: [320, 480],
  },
}

export default config
```

```tsx
// app/page.tsx (composant serveur)
import { surgeImage } from '@surge-media/client/next'
import Image from 'next/image'
import { surge } from '../lib/surge'

export default async function Home() {
  const hero = await surge.media.get('cm…')
  return (
    <Image {...surgeImage(hero)}
      sizes="(min-width: 1024px) 640px, 100vw" preload />
  )
}
```

- Le chargeur fonctionne dans les composants serveur ; la prop `loader` de `<Image>` exige un composant client.
- `images.remotePatterns` est inutile : Next.js ne l’applique pas à un chargeur personnalisé, et le chargeur SurgeMedia n’accepte que des URL SurgeMedia.
- Next.js ne donne à un chargeur qu’une largeur et une qualité : le serveur ne peut donc pas recadrer. Pour remplir un cadre autour du point d’intérêt, recadrez en CSS : `fill`, `style={{ objectFit: 'cover', objectPosition: focusPosition(media, 1) }}` (`focusPosition` vient de `@surge-media/client`).
- La qualité 75, celle de Next.js par défaut, garde le défaut du serveur pour chaque format. Une autre qualité doit figurer dans `images.qualities`.

## Astro

```js
// astro.config.mjs
import { defineConfig } from 'astro/config'

export default defineConfig({
  image: {
    service: {
      entrypoint: '@surge-media/client/astro',
      config: { baseURL: 'https://media.example.com' },
    },
  },
})
```

```astro
---
import { surgeImage } from '@surge-media/client/astro'
import { Image, Picture } from 'astro:assets'
import { surge } from '../lib/surge'

const hero = await surge.media.get('cm…')
---
<Image {...surgeImage(hero, { width: 640 })} layout="constrained" priority />
<Image src={hero.urlTemplate ?? hero.url} alt={hero.altText ?? ''}
  width={240} height={240} fit="cover" gravity="attention" />
<Picture {...surgeImage(hero, { width: 480 })}
  formats={['avif', 'webp']} fallbackFormat="jpg" />
```

- `layout`, `widths` et `densities` fonctionnent comme d’habitude. `fit` est traduit (`scale-down` donne `inside` ; `none` ne change que le CSS, comme avec le service d’Astro). Les qualités nommées suivent Astro : `low` 25, `mid` 50, `high` 80, `max` 100.
- Les mots-clés de `position` ancrent le recadrage (`top right` donne `northeast`). `center`, qu’Astro impose à toute image `layout`, garde le point d’intérêt. Pour un centre strict, utilisez `gravity="center"`. SurgeMedia ajoute `gravity` et `preset`.
- `<Picture>` se replie par défaut sur le PNG : réglez `fallbackFormat="jpg"` pour les photos.
- Le service traite toutes les images du site. Une image importée de votre projet est rendue telle quelle, avec un avertissement en développement : envoyez-la dans SurgeMedia, ou placez-la dans `public/`.
- `image.domains` est inutile : `surgeImage()` donne déjà les dimensions.
- Un build statique lit les médias une fois par l’API et ne génère aucun fichier d’image : c’est SurgeMedia qui les sert.

## Largeurs, formats et quotas

- **Échelle de largeurs.** Chaque largeur demandée est arrondie à l’échelon supérieur de l’échelle (320 à 2 560 px), la même que celle des composants de `@surge-media/vue`. Un média a au plus 9 dérivés par format, quel que soit le framework, et toutes les pages partagent les mêmes URL dans les caches du serveur et du CDN. Au-delà de 2 560 px, c’est le plus grand échelon qui sert. Changez l’échelle avec l’option `widths` (`false` : largeurs exactes).
- **Formats.** `<NuxtPicture>` et `<Picture>` d’Astro produisent une source par format. Une image seule (`<NuxtImg>`, `next/image`, `<Image>` d’Astro) est servie en **WebP**, que lisent tous les navigateurs actuels ; changez-le avec l’option `format`. Le serveur ne choisit pas le format d’après l’en-tête `Accept` : chaque URL est un seul fichier en cache.
- **Options communes aux trois intégrations :** `baseURL`, `widths`, `format` et `maxDimension` (le `NUXT_MEDIA_TRANSFORM_MAX_DIMENSION` de votre serveur, 4 096 px par défaut).
- **Derrière un CDN**, toutes les requêtes viennent de quelques adresses : relevez `NUXT_MEDIA_TRANSFORM_RATE_LIMIT` ou mettez-le à `0`, sinon de nouvelles tailles risquent d’être refusées (`429`) lors des pics de trafic.

## Politiques de transformation et médias privés

| Réglage du projet | Avec ces intégrations |
| --- | --- |
| Politique `OPEN` (par défaut), média public | Tout fonctionne, builds statiques compris. |
| Politique `SIGNED`, ou média privé | Passez le `urlTemplate` signé lu par votre serveur, pendant le rendu serveur, avec un cache plus court que son échéance. Pas pour un site statique : les liens expirent. |
| Politique `PRESETS` | Seul le modificateur `preset` fonctionne, sans largeurs libres. Choisissez `OPEN` pour ces intégrations. |

L’`url` d’un média n’est signée que pour l’original : pour un média privé, passez son `urlTemplate`, dont la signature couvre les dérivés.

## Aperçus pendant le chargement

Depuis SurgeMedia 0.3.0, l’API renvoie un `placeholder` pour chaque image, et pour chaque vidéo ou son qui a une image d’affiche ou une pochette : `{ thumbhash, color }`, ou `null` tant qu’il est en cours de calcul. `color` est la couleur moyenne (`null` pour une image transparente) ; `thumbhash` est une [ThumbHash](https://evanw.github.io/thumbhash/) d’une trentaine de caractères, un aperçu flou de l’image. Les trois entrées exportent :

- `placeholderColor(media)` : la couleur en `#rrggbb`, ou `null` ;
- `placeholderDataUrl(media)` : la ThumbHash décodée en URL `data:` d’une image PNG (4 à 6 Kio), ou `null` ;
- `placeholderStyle(media, mode)` : le fond sous forme d’objet de style (`color`, `thumbhash` ou `none`).

```vue
<!-- Nuxt Image : affiché jusqu’au chargement de l’image -->
<NuxtImg v-bind="surgeImage(hero)" sizes="sm:100vw md:640px"
  :placeholder="placeholderDataUrl(hero) ?? undefined" />
```

```tsx
// Next.js
import { placeholderDataUrl, surgeImage } from '@surge-media/client/next'

<Image {...surgeImage(hero)} placeholder={placeholderDataUrl(hero) ?? 'empty'} />
```

```astro
---
// Astro : une couleur de fond derrière l’image, images opaques seulement
---
<Image {...surgeImage(hero, { width: 640, placeholder: 'color' })} />
```

Avec Astro, `surgeImage(media, { placeholder })` ajoute un attribut `style` avec le fond. Aucun script ne le retire : il n’est donc ajouté qu’aux images opaques, qui le recouvrent entièrement. Préférez `color` (une trentaine d’octets par image) à `thumbhash`, qui ajoute 4 à 6 Kio de HTML par image. Nuxt Image et Next.js retirent eux-mêmes leur aperçu une fois l’image chargée.

Les composants de `@surge-media/vue` affichent la couleur par défaut (option `placeholder`, voir [SDK et composants](../sdks/#aperçus-pendant-le-chargement)).

## Applications d’exemple

Le dépôt contient une petite application pour chaque framework dans [`apps/examples`](https://github.com/mahmoud-nb/surge-media/tree/main/apps/examples), avec une image fluide, des tailles fixes avec densités, un recadrage autour du point d’intérêt et une image multiformat.

## Voir aussi

- [SDK et composants](../sdks/)
- [Transformations d’images](../image-transformations/)
- [Créer une intégration pour un framework](../framework-integration/)
- [Migrer vers SurgeMedia](../../guides/migrating/#changer-vos-composants-dimage)
