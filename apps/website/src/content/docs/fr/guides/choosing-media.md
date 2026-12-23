---
title: Choisir et montrer des médias
description: "Ajouter à votre application Vue ou Nuxt un sélecteur de médias, un champ de formulaire et une galerie, avec un dossier par client et des jetons limités à ce dossier."
---

Vos utilisateurs peuvent choisir des médias de SurgeMedia sans quitter votre application : l’image d’un produit, les photos d’une annonce, la bande-annonce d’un film. Ce guide montre comment ajouter un champ à un formulaire, enregistrer le choix, l’afficher, et donner à chaque client son propre dossier. Il s’appuie sur `@surge-media/vue` et demande SurgeMedia 0.5.0 ou plus récent.

:::caution[C’est le jeton qui limite l’accès, pas l’affichage]
Les props `query`, `accept`, `folders` et `upload` ne changent que ce qui est montré. Un jeton délégué qui a la portée `media:read` lit **tous** les médias du projet, privés compris. Si vos clients ne doivent pas voir les fichiers des autres, émettez leur jeton avec `folderId` : voir [Un dossier par client](#un-dossier-par-client).
:::

## Quel composant utiliser

| Besoin | Composant |
| --- | --- |
| Un champ dans un formulaire, avec les médias choisis, leur ordre et leur retrait | `SmMediaField` |
| Votre propre bouton, qui ouvre une fenêtre de choix | `SmMediaPicker` |
| Une page « Médias » à parcourir, avec ou sans choix | `SmMediaBrowser` |
| Une grille de vignettes avec visionneuse, pour vos visiteurs | `SmGallery` |

Le [playground](https://playground.usesurgemedia.com/fr/recipes/product-form) montre un formulaire complet, avec son code.

## Ajouter un champ à un formulaire

```vue
<script setup lang="ts">
import { SmMediaField } from '@surge-media/vue'
import { ref } from 'vue'

const cover = ref<string | null>(null)
const photos = ref<string[]>([])
</script>

<template>
  <form method="post" action="/products">
    <SmMediaField v-model="cover" name="cover" label="Image principale" :accept="['image']" required />
    <SmMediaField v-model="photos" name="photos" label="Autres photos" multiple :max="5" />
    <button>Enregistrer</button>
  </form>
</template>
```

- **La valeur est un identifiant**, ou `null` ; avec `multiple`, la liste des identifiants, dans l’ordre choisi. Enregistrez ces identifiants avec votre contenu, jamais des URL : celle d’un média privé expire.
- **`name`** ajoute des champs masqués, pour un formulaire HTML classique. Sans lui, lisez `v-model`.
- **La validation reste la vôtre** : `required` indique seulement que le champ est obligatoire. Écrivez votre message dans `error`, puis appelez `focus()` sur la référence du composant pour y mener l’utilisateur.
- L’ordre se change avec des boutons « Monter » et « Descendre », utilisables au clavier et au doigt.
- Un média supprimé entre-temps reste dans la valeur, signalé « Média introuvable », jusqu’à ce que l’utilisateur le retire. Le composant ne modifie jamais votre contenu en silence.

## Ouvrir le sélecteur depuis votre bouton

```vue
<script setup lang="ts">
import type { Media } from '@surge-media/client'
import { SmMediaPicker } from '@surge-media/vue'
import { ref } from 'vue'

const open = ref(false)

function insert([media]: Media[]) {
  // Par exemple : insérer l'image dans un éditeur de texte
}
</script>

<template>
  <button type="button" @click="open = true">Insérer une image</button>
  <SmMediaPicker v-model:open="open" :accept="['image']" @select="insert" />
</template>
```

Un seul média : un clic le choisit et ferme la fenêtre. Plusieurs (`multiple`) : rien n’est transmis avant le bouton « Ajouter », et Annuler ou la touche Échap gardent l’ancien choix. Avec `inline`, le sélecteur prend place dans la page, sans fenêtre, et chaque choix est transmis aussitôt.

L’onglet **Envoyer** apparaît quand le jeton a la portée `media:upload`. Un fichier envoyé arrive dans le dossier affiché et devient le média choisi. Pour demander un texte alternatif avant l’envoi, remplacez le contenu de l’onglet :

```vue
<SmMediaPicker v-model="cover" v-model:open="open">
  <template #upload="{ uploader }">
    <SmUploader v-bind="uploader" details />
  </template>
</SmMediaPicker>
```

Avec une **clé publique**, le sélecteur ne montre que la liste publique du projet, si elle est activée : ni dossiers, ni envoi. Pour un back-office, utilisez des [jetons délégués](../../reference/sdks/#envoyer-des-fichiers).

## Afficher les médias choisis

Lisez les médias sur votre serveur à partir des identifiants enregistrés, puis donnez-les aux composants : la page arrive complète, sans clé dans le navigateur.

```ts
// Sur votre serveur, avec un client qui lit le projet
async function readMedia(ids: string[]) {
  const media = await Promise.all(ids.map(id => client.media.get(id).catch((error) => {
    if (error.status === 404) return null // supprimé depuis
    throw error
  })))
  return media.filter(item => item !== null)
}

const photos = await readMedia(product.photoIds)
```

```vue
<SmImage :media="cover" sizes="(min-width: 960px) 50vw, 100vw" priority />
<SmGallery :media="photos" label="Photos du produit" />
```

Un média supprimé répond `404` : l’exemple l’ignore, le reste de la page s’affiche.

## Un dossier par client

Si votre application a plusieurs clients, donnez à chacun un dossier du projet, et limitez son jeton à ce dossier. Il devient alors sa racine : listes, recherche, envois et fichiers privés s’arrêtent là.

**1. Créez le dossier** en même temps que le compte du client, depuis votre serveur, et gardez son identifiant :

```bash
curl -X POST "https://media.example.com/api/v1/projects/cm…/folders" \
  -H "Authorization: Bearer $SURGE_MEDIA_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Client 1042"}'
```

**2. Émettez les jetons avec `folderId`**, après votre propre authentification :

```ts
import { createDelegatedToken, UPLOAD_SCOPES } from '@surge-media/client/server'

app.post('/api/surge-media/token', async (req, res) => {
  const user = req.user // votre propre authentification
  if (!user) return res.sendStatus(401)
  res.json(await createDelegatedToken({
    baseUrl: process.env.SURGE_MEDIA_URL!,
    projectId: process.env.SURGE_MEDIA_PROJECT!,
    secretKey: process.env.SURGE_MEDIA_SECRET_KEY!,
    scopes: UPLOAD_SCOPES,
    folderId: user.mediaFolderId, // jamais une valeur venue du navigateur
    subject: String(user.id),
    origin: 'https://app.example.com',
  }))
})
```

Pour que le client organise lui-même ses sous-dossiers, ajoutez `'media:write'` aux portées et `folder-actions` au composant.

**3. Vérifiez les identifiants reçus.** Un formulaire peut être modifié : un client pourrait envoyer l’identifiant d’un média qui n’est pas à lui, et votre serveur l’afficherait. Relisez donc chaque média avec un jeton limité au même dossier ; ailleurs, l’API répond `404`.

```ts
import { createSurgeClient } from '@surge-media/client'
import { createDelegatedToken, DISPLAY_SCOPES } from '@surge-media/client/server'

function customerClient(folderId: string) {
  const baseUrl = process.env.SURGE_MEDIA_URL!
  const projectId = process.env.SURGE_MEDIA_PROJECT!
  const secretKey = process.env.SURGE_MEDIA_SECRET_KEY!
  return createSurgeClient({
    baseUrl,
    projectId,
    getToken: () => createDelegatedToken({ baseUrl, projectId, secretKey, scopes: DISPLAY_SCOPES, folderId }),
  })
}

// À l'enregistrement : lève une erreur si un média n'est pas dans le dossier du client
const { media } = customerClient(user.mediaFolderId)
await Promise.all(photoIds.map(id => media.get(id)))
```

Les détails et les limites de ces jetons sont dans [Sécurité et contrôle d’accès](../security/#limiter-un-jeton-à-un-dossier).

## Thème et Tailwind CSS

Le thème facultatif est rangé dans une couche CSS, `surge-media`, que vos styles remplacent toujours. Avec Tailwind CSS 4, sa feuille de remise à zéro en fait autant et retire bordures et marges aux composants. Déclarez l’ordre des couches en tête de votre feuille, et chargez-la avant le thème :

```css
/* main.css */
@layer theme, base, surge-media, components, utilities;
@import "tailwindcss";
```

```ts
import './main.css'
import '@surge-media/vue/style.css'
```

Avec Nuxt : `css: ['~/assets/css/main.css', '@surge-media/vue/style.css']`, dans cet ordre.

## Statistiques

Parcourir pour choisir n’est pas regarder : les vignettes du navigateur, du sélecteur et du champ ne comptent pas dans les vues. Les médias affichés à vos visiteurs, eux, comptent si vous avez activé le [signal des composants](../../reference/sdks/#vues-et-lectures).
