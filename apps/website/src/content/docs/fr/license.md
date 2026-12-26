---
title: Licence
description: SurgeMedia est distribué sous Business Source License 1.1 — code source public, production gratuite sous 500 000 USD de chiffre d’affaires annuel, Apache 2.0 au bout de trois ans.
---

SurgeMedia est distribué sous **Business Source License 1.1** (identifiant SPDX `BUSL-1.1`). Le code source est public, mais il ne s’agit pas d’une licence open source au sens de l’OSI — chaque version devient open source trois ans après sa publication.

## En résumé

- **Développement, tests et évaluation** — gratuits pour tous, quelle que soit votre taille.
- **Utilisation en production** — gratuite, **sauf** dans trois cas qui exigent une [licence commerciale](../pricing/) :
  1. **Seuil de chiffre d’affaires** — l’entité qui utilise SurgeMedia (ou pour le compte de laquelle il est utilisé), avec ses sociétés affiliées, a réalisé plus de **500 000 USD** de chiffre d’affaires brut lors de son dernier exercice clos ;
  2. **Service hébergé concurrent** — SurgeMedia, modifié ou non, est proposé à des tiers comme service de médias hébergé (stockage de médias « as a service », CMS de médias headless…), quel que soit votre chiffre d’affaires ;
  3. **Fonctions sous licence** — une fonction qui exige une clé de licence (voir plus bas) est utilisée en production sans clé valable qui la couvre, quel que soit votre chiffre d’affaires. Retirer ou contourner la vérification de la clé n’y change rien.
- **Licence de conversion** — chaque version passe sous **licence Apache 2.0** trois ans après sa première publication.

## Ce qui n’est pas un service hébergé concurrent

- Utiliser SurgeMedia pour stocker, traiter ou diffuser les médias de **vos propres** sites, applications, produits ou services, même lorsque vos utilisateurs y envoient ou y consultent des médias.
- Héberger une **instance dédiée à un client**, uniquement pour ses propres sites, applications ou usages internes, dans le cadre d’autres prestations que vous lui fournissez (conception, développement, maintenance), et sans la commercialiser comme une offre de médias autonome. Le seuil de chiffre d’affaires s’applique alors à vous comme à votre client.

## Fonctions qui exigent une clé de licence

| Fonction | Offres | Depuis |
| --- | --- | --- |
| [Authentification unique](../guides/single-sign-on/) pour l’administration | Business et supérieures | 0.6.0 |

La clé n’est nécessaire que pour l’**usage en production** : le développement, les tests et l’évaluation restent gratuits, sans clé. Les autres fonctions réservées aux offres payantes, comme l’export du journal d’audit vers un SIEM, seront listées ici à leur sortie.

Ces fonctions s’activent par une clé de licence installée dans **Réglages › Licence** ou dans la variable `NUXT_LICENSE_KEY`, vérifiée sur votre serveur sans aucun appel extérieur. Tout le reste — gestion et diffusion des médias, API, administration — ne dépend jamais d’une clé.

## Librairies front-end

Les paquets front-end **`@surge-media/client`** et **`@surge-media/vue`** sont distribués sous **licence MIT** : utilisez-les, modifiez-les et livrez-les dans n’importe quel projet, commercial ou non, quel que soit votre chiffre d’affaires. Ils ne font pas partie de l’œuvre couverte par la Business Source License, qui s’applique au serveur SurgeMedia (`@surge-media/core`) auquel ils se connectent.

## Usage gratuit : une demande, pas une condition

Si vous utilisez SurgeMedia gratuitement, nous aimerions le savoir : c’est ce qui fait vivre le projet. **Ce n’est pas une condition de la licence** : l’oublier, ou ne pas pouvoir le faire (confidentialité, outil interne…), ne remet jamais en cause votre droit d’utiliser SurgeMedia.

- **Faites-vous connaître.** Le bouton facultatif **Enregistrer cette instance**, dans **Réglages › Licence**, prépare un e-mail que vous relisez et envoyez vous-même ; SurgeMedia n’envoie jamais rien de lui-même. Vous pouvez aussi simplement [nous écrire](mailto:licensing@surgeup.org?subject=Nous%20utilisons%20SurgeMedia).
- **Mentionnez SurgeMedia** là où vous citez les outils que vous utilisez (page de crédits, documentation, article, conférence), avec un lien vers [usesurgemedia.com](https://usesurgemedia.com/).

En retour :

- vous êtes prévenu des **avis de sécurité et des versions importantes** ;
- vos retours **comptent dans la feuille de route** ;
- avec votre **accord écrit uniquement**, votre organisation peut figurer parmi les utilisateurs de SurgeMedia. Nous ne publions jamais un nom ou un logo sans lui.

## Des questions ?

La [FAQ des tarifs](../pricing/#faq) répond aux questions les plus courantes. Pour d’autres arrangements de licence, [contactez-nous](mailto:licensing@surgeup.org?subject=Licence%20SurgeMedia).

:::caution
Cette page est un résumé sans valeur juridique. Seul le texte anglais du fichier [LICENSE](https://github.com/mahmoud-nb/surge-media/blob/main/LICENSE) fait foi.
:::
