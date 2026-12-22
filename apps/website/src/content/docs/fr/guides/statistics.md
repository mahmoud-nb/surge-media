---
title: Statistiques
description: "Voir ce que diffuse votre plateforme de médias : requêtes, bande passante, vues et lectures, pays, export CSV, rapport mensuel et API, sans cookie ni traceur tiers."
---

SurgeMedia compte ce qu’il diffuse et le montre dans l’administration : quels médias sont servis, quelle bande passante ils utilisent, quels sites les affichent, et quels médias ne sont plus demandés. Les compteurs restent dans votre propre base de données : aucun cookie, aucun service tiers, aucun profil de visiteur. Disponible depuis SurgeMedia 0.4.0, dans toutes les éditions, et activé par défaut.

## Où les trouver

| Emplacement | Ce que l’on y voit |
| --- | --- |
| Page **Statistiques** | Tous les espaces que vous pouvez lire : totaux, graphique, médias les plus servis, répartitions, de 24 heures à 12 mois |
| Onglet **Statistiques** d’un projet | La même chose, pour ce projet |
| Page d’un média, bloc **Diffusion (30 jours)** | Les 30 derniers jours de ce média et sa dernière diffusion |
| Listes de médias, filtres **Jamais servis** et **Non servis depuis 90 jours** | Les médias dont vous n’avez peut-être plus besoin |
| **Clés d’API** et **Jetons personnels** | Les appels faits avec chaque identifiant, par route, statut et durée |

Chaque compte ne voit que les projets dont il peut lire les médias. Les clés d’API d’un projet sont montrées à ses propriétaires et à ses développeurs.

## Ce qui est compté

- **Requêtes servies** : originaux, transformations d’images, rendus vidéo, affiches. Une vidéo lue en plusieurs plages compte pour une seule requête.
- **Octets envoyés** : ce qui a réellement été transmis, téléchargements interrompus compris.
- **Bande passante évitée** : l’écart entre l’original et le fichier plus léger envoyé à sa place.
- **Lectures en streaming** : chaque ouverture d’un flux adaptatif (HLS) par un lecteur.
- **Réponses 304**, refus (lien expiré, média privé…) et robots déclarés, chacun compté à part.
- **Répartitions** : formats, fichiers servis, préréglages, sites d’affichage (domaine seulement), pays, refus, robots, clients.

Les aperçus de l’administration ne sont jamais comptés. Les chiffres ont au plus une minute de retard ; sur une très grande installation, le classement des médias les plus servis peut en avoir jusqu’à 5.

:::caution[Derrière un CDN]
Un CDN répond lui-même à la plupart des requêtes : SurgeMedia ne compte que celles qui lui parviennent. Pour savoir ce que les visiteurs voient vraiment, activez les vues et les lectures.
:::

## Vues et lectures

Les composants de `@surge-media/vue` et le client JavaScript peuvent signaler les médias réellement **vus** (visibles au moins à moitié pendant une seconde) et les vidéos ou les sons **lus**, avec la progression de chaque lecture. L’option est désactivée par défaut. Pour l’activer :

```ts
app.use(createSurgeMedia({ baseUrl, projectId, publishableKey, analytics: true }))
```

Ces chiffres restent justes derrière un CDN. Les options sont décrites dans [Vues et lectures](../../reference/sdks/#vues-et-lectures).

## Pays

SurgeMedia peut compter les requêtes par pays. C’est facultatif et désactivé par défaut : il faut une **base GeoIP**, un fichier qui associe les adresses IP aux pays. Il n’y a rien à installer : vous placez le fichier sur le serveur où tourne SurgeMedia et vous indiquez son chemin. SurgeMedia le lit lui-même et n’appelle aucun service de localisation.

Le paquet npm et l’image Docker ne contiennent pas ce fichier : c’est à vous de le télécharger et d’accepter la licence de son éditeur.

### Choisir une base

Toute base de pays au format MMDB convient. Ces deux-là sont gratuites :

| Base | Compte | Mises à jour | Conditions |
| --- | --- | --- | --- |
| [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite) | Aucun | Mensuelles, à télécharger à la main | Citer la source (Creative Commons BY 4.0) |
| [MaxMind GeoLite2 Country](https://dev.maxmind.com/geoip/geolite2-free-geolocation-data/) | Compte gratuit et clé de licence | Automatiques avec `geoipupdate` | Citer la source et supprimer les anciennes versions dans les 30 jours qui suivent une nouvelle |

Ces conditions peuvent changer : lisez-les sur le site de l’éditeur. Une base de villes convient aussi, mais seul le pays y est lu.

### Installer le fichier

Placez-le dans un dossier du serveur, hors du code de votre application, où SurgeMedia a le droit de le lire. Les fichiers de DB-IP sont compressés : extrayez-les d’abord.

```bash
sudo mkdir -p /var/lib/GeoIP
gunzip dbip-country-lite-2026-12.mmdb.gz
sudo mv dbip-country-lite-2026-12.mmdb /var/lib/GeoIP/country.mmdb
sudo chmod 644 /var/lib/GeoIP/country.mmdb
```

**Avec le paquet npm**, indiquez le chemin dans l’environnement du serveur, puis redémarrez-le :

```bash
NUXT_ANALYTICS_GEOIP_DB="/var/lib/GeoIP/country.mmdb"
```

**Avec Docker**, montez le dossier en lecture seule et indiquez le chemin vu du conteneur :

```yaml
services:
  surge-media:
    environment:
      NUXT_ANALYTICS_GEOIP_DB: /geoip/country.mmdb
    volumes:
      - data:/app/data
      - /var/lib/GeoIP:/geoip:ro
```

Lancez ensuite `docker compose up -d`. Montez le dossier plutôt que le fichier seul : sinon, le conteneur peut continuer à lire l’ancien fichier après une mise à jour.

### Vérifier que tout fonctionne

**Réglages › Statistiques** affiche, à la ligne **Pays des visiteurs**, la base utilisée et sa date. Sinon, la page dit pourquoi les pays ne sont pas comptés :

| Message | Que faire |
| --- | --- |
| Aucune base GeoIP | Renseignez `NUXT_ANALYTICS_GEOIP_DB` et redémarrez le serveur |
| Le fichier est introuvable | Vérifiez le chemin ; avec Docker, celui vu du conteneur |
| Pas une base MMDB lisible | Vérifiez que le fichier est extrait (`.mmdb`, et non `.mmdb.gz` ou `.csv`) et que SurgeMedia a le droit de le lire |

La répartition **Pays** apparaît dans les pages Statistiques après les premières requêtes, en moins d’une minute. Les requêtes antérieures ne sont pas comptées après coup. Sur votre propre ordinateur, toutes les requêtes viennent d’une adresse locale, qui n’appartient à aucun pays : elles sont comptées comme inconnues.

### Tenir la base à jour

Remplacez le fichier : SurgeMedia le relit en moins d’une minute, sans redémarrage. Si le nouveau fichier est illisible, la base précédente reste utilisée. Avec MaxMind, [planifiez `geoipupdate`](https://dev.maxmind.com/geoip/updating-databases/) (en anglais) et faites pointer la variable vers le fichier qu’il écrit, `GeoLite2-Country.mmdb`.

### Derrière un proxy ou un CDN

Le pays est celui de l’adresse que voit SurgeMedia. Réglez `NUXT_TRUST_PROXY` pour que ce soit celle du visiteur et non celle du proxy, sinon toutes les requêtes sembleront venir du même pays. Un CDN répond aussi lui-même à beaucoup de requêtes, qui ne sont pas comptées.

### Adresses IP

L’adresse de chaque requête est recherchée en mémoire, sur votre serveur, puis oubliée : seul le pays s’ajoute aux totaux.

## Médias les plus servis

La liste montre les 25 premiers médias, et le bouton placé dessous en ajoute jusqu’à 50 en tout. Classez-les par requêtes, octets envoyés, vues ou lectures, et filtrez-les par type : images, vidéos ou audio. Un média supprimé n’a plus de type : il n’apparaît que sans filtre.

## Exporter en CSV

**Exporter en CSV**, dans les pages Statistiques, télécharge les chiffres de l’espace et de la période affichés, prêts pour un tableur. Choisissez le contenu du fichier :

- **Évolution** : une ligne par heure, par jour ou par mois, avec tous les compteurs ;
- **Médias** : une ligne par média servi, 5 000 au plus, avec le classement et le type choisis dans la page ;
- **Répartitions** : une ligne par format, préréglage, site, pays, etc.

Les colonnes portent les mêmes noms que dans l’API. Le séparateur suit la langue de l’interface : point-virgule en français, virgule en anglais.

## Rapport mensuel par e-mail

Dans **Mon compte**, chaque personne peut s’abonner à un rapport envoyé au début de chaque mois : requêtes et bande passante du mois écoulé comparées à celles du mois précédent, espaces et médias les plus servis. Il ne porte que sur les espaces que cette personne peut lire, et suppose que l’envoi d’e-mails est configuré sur l’installation.

## Depuis votre application

Une clé secrète ou un jeton personnel doté de la portée `stats:read` peut lire les statistiques du projet :

```bash
curl -H "Authorization: Bearer $SURGE_MEDIA_API_KEY" \
  "https://media.example.com/api/v1/projects/$PROJECT_ID/stats?period=30d"
```

| Route | Contenu |
| --- | --- |
| `GET /api/v1/projects/{projectId}/stats` | Totaux et série |
| `GET /api/v1/projects/{projectId}/stats/media` | Médias les plus servis, classés par `requests`, `bytes`, `views` ou `plays` |
| `GET /api/v1/projects/{projectId}/stats/breakdown/{dimension}` | Une répartition : `format`, `target`, `preset`, `referrer`, `country`, `error`, `robot` ou `client` |
| `GET /api/v1/projects/{projectId}/media/{mediaId}/stats` | Un média sur 30 jours |

La documentation interactive de l’API de votre installation décrit chaque champ. Pour la supervision technique (temps de réponse, files d’attente, mémoire), utilisez plutôt les [métriques Prometheus](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#141-prometheus-metrics) (en anglais).

## Vie privée

- **Jamais enregistrés** : adresse IP, cookie, identifiant de visiteur ou d’appareil, caractéristiques du navigateur, adresse de la page qui affiche le média.
- **Enregistrés** : totaux par espace (heure, jour et mois) et par média (jour et mois), avec le domaine du site d’affichage, le type de client et, si vous avez installé une base, le pays.
- Le décompte des sites d’affichage et la réception des vues et lectures se désactivent dans **Réglages › Statistiques** ; chaque projet peut aussi refuser les vues et lectures.
- Les totaux horaires sont gardés 48 heures, les totaux quotidiens 90 jours et, par défaut, les totaux mensuels 13 mois.
- Un administrateur peut tout effacer, ou effacer tout ce qui précède une date.

Le guide d’installation contient un [paragraphe à adapter pour votre politique de confidentialité](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#713-delivery-and-api-statistics), en français et en anglais.

## Réglages

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `NUXT_ANALYTICS_ENABLED` | `on` | `off` : rien n’est compté et les pages sont masquées |
| `NUXT_ANALYTICS_RETENTION_DAYS` | `395` | Nombre de jours de conservation des totaux mensuels (30 à 1100) |
| `NUXT_ANALYTICS_TIMEZONE` | `UTC` | Fuseau des jours et des mois, par exemple `Europe/Paris` |
| `NUXT_ANALYTICS_GEOIP_DB` | aucun | Chemin de la base de pays |
