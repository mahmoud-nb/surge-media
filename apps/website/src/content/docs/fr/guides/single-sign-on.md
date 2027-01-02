---
title: Authentification unique (SSO)
description: "Vos équipes se connectent à l’administration de SurgeMedia avec leur compte d’entreprise (OpenID Connect) : Microsoft Entra ID, Google Workspace, Okta, Keycloak. Mise en place, rôles, comptes de secours, départs."
---

Vos équipes peuvent se connecter à l’administration avec leur **compte d’entreprise**, grâce à OpenID Connect : Microsoft Entra ID, Google Workspace, Okta, Keycloak ou tout autre fournisseur compatible. Disponible depuis SurgeMedia 0.6.0.

:::note[Licence]
En production, l’authentification unique demande une clé de licence : elle fait partie des offres [Business et supérieures](../../pricing/). Vous pouvez l’essayer en entier, gratuitement et sans clé, en déclarant l’usage **Évaluation** dans **Réglages › Licence**.
:::

Elle ne concerne que l’administration. Les clés d’API, les jetons et la diffusion des médias fonctionnent comme avant.

## Avant de commencer

- Votre installation a une adresse publique en HTTPS, réglée dans `NUXT_SITE_URL`.
- Vous pouvez déclarer une application chez votre fournisseur d’identité, ou vous savez qui peut le faire.
- Vous êtes administrateur de SurgeMedia.

## Mise en service

1. Dans **Réglages › Authentification unique (SSO)**, copiez l’**adresse de retour** : `https://media.example.com/api/auth/sso/callback`.
2. Déclarez SurgeMedia chez votre fournisseur comme une application web **avec un secret client**, en donnant cette adresse. Le détail pour chaque fournisseur est [plus bas](#régler-votre-fournisseur).
3. De retour dans SurgeMedia, saisissez le nom affiché, l’adresse du fournisseur (issuer), l’identifiant client et le secret client. Ajoutez la date de fin du secret : le tableau de bord vous prévient 30 jours avant, car un secret échu bloque toutes les connexions par le fournisseur.
4. Indiquez les **domaines autorisés**, par exemple `example.com`.
5. Enregistrez, puis choisissez **Essayer la connexion**. La page montre ce que le fournisseur a envoyé, avec le compte et le rôle qui en résulteraient. L’essai ne crée rien et n’ouvre aucune session.
6. Choisissez **Activer la connexion**. La page de connexion propose maintenant « Se connecter avec… ». Le mot de passe reste possible.

## Qui peut entrer

| Personne | À la première connexion |
| --- | --- |
| A déjà un compte SurgeMedia | Le compte est relié, si l’adresse e-mail est dans un domaine autorisé et vérifiée par le fournisseur. |
| Administrateur | Jamais relié automatiquement : il se connecte avec son mot de passe, puis choisit **Relier** dans **Mon compte**. |
| N’a pas de compte | Refus, sauf si vous activez **Créer les comptes automatiquement**, pour vos domaines ou pour certains groupes seulement. Le nouveau compte est Éditeur, sans aucun projet. |

Ensuite, SurgeMedia reconnaît la personne à son identifiant chez le fournisseur, et non à son adresse e-mail : changer d’adresse ne change rien.

Une personne qui passe par le fournisseur n’a pas à saisir de code SurgeMedia : exigez le second facteur chez le fournisseur.

## Rôles

Par défaut, les rôles se règlent dans SurgeMedia. Ils peuvent aussi venir du fournisseur : indiquez où lire les groupes, puis associez chaque groupe à un rôle. Le rôle le plus élevé l’emporte. Il est relu à chaque connexion, et une personne sans groupe reconnu est refusée.

Les membres d’un projet se gèrent toujours dans SurgeMedia : voir [Rôles et responsabilités](../roles/).

## Régler votre fournisseur

Nous testons l’intégration avec Keycloak 26. Les étapes des autres fournisseurs suivent leur documentation, et l’essai intégré vous dit s’il manque quelque chose. Les libellés sont ceux des consoles en anglais.

### Microsoft Entra ID

Adresse du fournisseur : `https://login.microsoftonline.com/<ID du locataire>/v2.0`

1. Dans le [centre d’administration](https://entra.microsoft.com), ouvrez **Entra ID › App registrations › New registration** et choisissez **Single tenant only**.
2. Dans **Authentication › Add Redirect URI › Web**, collez l’adresse de retour.
3. Dans **Certificates & secrets › Client secrets**, créez un secret et copiez aussitôt sa valeur (**Value**) : elle n’est plus jamais affichée. Il dure 24 mois au plus.
4. Dans **Token configuration › Add optional claim › ID**, ajoutez `auth_time`. Sans cette donnée, les personnes sans mot de passe ne peuvent pas confirmer les [actions sensibles](#actions-sensibles).
5. Dans SurgeMedia, activez **Les adresses de ce fournisseur sont sûres**, car Entra ID ne dit pas si une adresse est vérifiée. Faites-le seulement si personne ne peut modifier la sienne dans votre annuaire.

Pour les rôles, préférez les **App roles** de votre application : attribuez-les dans **Enterprise apps › Users and groups**, saisissez `roles` dans **Où lire les groupes**, et associez la valeur (**Value**) de chaque rôle. Les groupes conviennent aussi, mais Entra ID ne les envoie plus au-delà de 200 par personne, et la connexion est alors refusée.

### Google Workspace

Adresse du fournisseur : `https://accounts.google.com`

1. Dans la [console Google Cloud](https://console.cloud.google.com/auth/clients), créez un client de type **Web application** et ajoutez l’adresse de retour. Limitez l’audience à votre organisation (**Internal**).
2. Dans SurgeMedia, indiquez vos **domaines autorisés** : ils sont obligatoires, et SurgeMedia vérifie l’organisation annoncée par Google. Un compte Gmail personnel est refusé.
3. Pour les actions sensibles, choisissez **Un nouveau passage suffit** : Google ne sait pas imposer une nouvelle identification.

Google n’envoie pas les groupes : les rôles se règlent dans SurgeMedia.

### Okta

Adresse du fournisseur : `https://<votre-domaine>.okta.com`

1. Dans **Applications › Create App Integration**, choisissez **OIDC - OpenID Connect**, puis **Web Application**. Collez l’adresse de retour dans **Sign-in redirect URIs**, et limitez les attributions aux personnes concernées.
2. Copiez l’identifiant client et le secret client depuis l’onglet **General**.
3. Pour les rôles, ouvrez **Sign On › OpenID Connect ID Token** et ajoutez une donnée nommée `groups`, avec un filtre qui ne garde que les groupes utiles (100 au plus). Dans SurgeMedia, ajoutez `groups` aux **Portées supplémentaires**.

### Keycloak

Adresse du fournisseur : `https://<hôte>/realms/<royaume>`

1. Dans votre royaume, ouvrez **Clients › Create client** et choisissez **OpenID Connect**. Activez **Client authentication**, gardez **Standard flow**, et collez l’adresse de retour dans **Valid redirect URIs**.
2. Copiez le secret client depuis l’onglet **Credentials**.
3. Pour les rôles, dans l’onglet **Client scopes** de ce client, ouvrez **`<client>-dedicated`** et ajoutez un « mapper » **Group Membership** : nom de la donnée (**Token Claim Name**) `groups`, **Full group path** désactivé, **Add to ID token** activé.

Votre annuaire ne parle que **SAML** ? Keycloak ou Authentik peuvent faire le pont avec SurgeMedia. La prise en charge directe de SAML peut être développée sur demande : [écrivez-nous](mailto:licensing@surgeup.org?subject=SurgeMedia%20SAML).

## Actions sensibles

Créer une clé secrète, changer un rôle ou gérer les membres demande une confirmation de moins de 10 minutes. Sans mot de passe, la personne confirme chez le fournisseur, dans une petite fenêtre, puis son action reprend là où elle s’était arrêtée.

Par défaut, le fournisseur doit prouver que la personne vient de s’identifier. S’il ne sait pas le faire, comme Google, choisissez **Un nouveau passage suffit**. Une session restée ouverte chez le fournisseur, sur un ordinateur déverrouillé, suffit alors pour confirmer.

## Comptes de secours

Vous pouvez réserver le mot de passe à des **comptes de secours**, pour que tous les autres passent toujours par le fournisseur. SurgeMedia vérifie d’abord que vous n’allez pas vous enfermer dehors : votre propre compte doit être relié, et au moins un compte de secours doit être prêt (un administrateur avec un mot de passe et la double authentification).

Gardez le mot de passe et les codes de secours de ce compte en lieu sûr. Chacune de ses connexions est inscrite au journal d’audit et signalée aux administrateurs par e-mail.

Si le fournisseur est en panne et qu’aucun compte de secours n’est utilisable, deux commandes sur le serveur redonnent l’accès :

```bash
npx surge-media sso disable                          # le mot de passe revient pour tous les comptes
npx surge-media user password-link admin@example.com # nouveau mot de passe pour ce compte, si besoin
```

## Quand une personne part

1. Désactivez son compte **chez le fournisseur** : elle ne peut plus se connecter.
2. Désactivez aussi son compte **dans SurgeMedia**, depuis sa fiche dans **Utilisateurs**. Ses sessions se ferment aussitôt et ses jetons d’accès personnels cessent de fonctionner.
3. Remplacez les clés d’API secrètes qu’elle connaissait : elles appartiennent au projet.

Ne sautez pas la deuxième étape. SurgeMedia n’est pas prévenu quand un compte est désactivé chez le fournisseur : une session ouverte dure jusqu’à son terme (12 heures par défaut), et les jetons d’accès personnels continuent de fonctionner.

## Bon à savoir

- **Fournisseur en panne** : plus personne ne peut se connecter, sauf les comptes de secours. Les sessions ouvertes, la diffusion des médias et l’API continuent.
- **Licence terminée** : après la période de grâce de 30 jours, le mot de passe revient pour tous. Personne ne reste dehors.
- **Un seul fournisseur** par installation.
- **Se déconnecter** de SurgeMedia ne ferme pas la session du fournisseur : le bouton de connexion peut donc rouvrir le même compte sans rien demander. La page de connexion le rappelle. Sur un ordinateur partagé, déconnectez-vous aussi du fournisseur.
- **Changer de compte** : le lien **Utiliser un autre compte**, sous le bouton de connexion, demande au fournisseur de laisser choisir le compte ou de redemander la connexion.
- **Les visiteurs de vos sites** ne sont pas concernés : votre application les identifie et leur donne des [jetons délégués](../security/#envois-directs-avec-les-jetons-délégués).

Le [guide d’installation](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#718-single-sign-on-sso) (en anglais) couvre le côté serveur : autorité de certification interne, secret client hors de la base, dépannage.

## Voir aussi

- [Sécurité et contrôle d’accès](../security/)
- [Rôles et responsabilités](../roles/)
