---
title: Supervision
description: "Savoir que votre installation va bien : sonde de santé, alertes par e-mail ou webhook, métriques Prometheus, journaux JSON et traces OpenTelemetry."
---

SurgeMedia se surveille lui-même et prévient quand quelque chose ne va pas. Il fournit aussi de quoi alimenter vos propres outils : une sonde, des métriques, des journaux et des traces. Rien ne passe par un service de l’éditeur. Alertes, journaux JSON et traces : à partir de SurgeMedia 0.5.0, dans toutes les éditions.

## Par où commencer

| Vous voulez | Mettez en place |
| --- | --- |
| Savoir que le serveur est arrêté | Une sonde **externe** sur `/api/health` |
| Être prévenu d’un disque plein, d’un stockage injoignable, de vidéos bloquées | Les [alertes d’exploitation](#alertes-dexploitation), par e-mail ou webhook |
| Suivre la charge et choisir vos propres seuils | Les [métriques Prometheus](#métriques-prometheus) |
| Retrouver la cause d’une erreur | Les [journaux JSON](#journaux) |
| Comprendre une lenteur | Les [traces OpenTelemetry](#traces-opentelemetry) |

Pour une petite installation, les deux premières lignes suffisent.

## Sonde de santé

`GET /api/health` répond **200** quand la base, le stockage et le traitement d’images répondent, **503** sinon. Elle ne révèle ni le nom de la machine ni la version. L’image Docker s’en sert comme `HEALTHCHECK`. La sonde répond en moins de 5 secondes, même si la base ou le stockage ne répond plus : réglez le délai de votre outil en conséquence.

:::caution[Un serveur arrêté ne prévient personne]
Les alertes partent du serveur. S’il est arrêté, figé ou coupé du réseau, aucun message ne sort. Interrogez `/api/health` depuis une autre machine, avec Uptime Kuma ou le service de votre hébergeur, par exemple.
:::

## Alertes d’exploitation

Chaque minute, le serveur vérifie ces conditions :

| Code | L’alerte s’ouvre quand |
| --- | --- |
| `disk.low` | Un volume où le serveur écrit a moins de 1 Go libre, ou moins de 5 % de sa taille (20 Go au plus) |
| `storage.unreachable` | Le stockage des médias ne répond plus depuis 3 vérifications |
| `database.unreachable` | La base ne répond plus depuis 3 vérifications |
| `database.pressure` | La base SQLite est sous pression |
| `video.stuck` | Des vidéos ou des sons attendent depuis 30 minutes et aucun traitement n’est en cours |
| `video.failures` | Au moins 5 traitements de vidéos ou de sons ont échoué définitivement en une heure |
| `webhooks.backlog` | Plus de 10 000 livraisons de webhooks sont en attente |
| `http.errors` | Au moins 2 % des réponses sont des erreurs 5xx sur 10 minutes, et au moins 20 |
| `license.expiring` | La licence commerciale expire dans moins de 30 jours, ou a expiré |

Vous recevez un message à l’ouverture, un rappel chaque jour tant que le problème dure (chaque semaine pour la licence), puis un message quand il est réglé. Avec plusieurs serveurs sur la même base, un seul envoie chaque message.

### Par e-mail

Dans **Mon compte › Alertes d’exploitation**, choisissez **S’abonner**. La section est réservée aux administrateurs, et l’envoi d’e-mails (SMTP) doit être configuré. Le tableau de bord vous le rappelle tant que personne n’est prévenu.

### Par webhook

Définissez deux variables, puis redémarrez le serveur :

```bash
NUXT_ALERTS_WEBHOOK_URL=https://n8n.example.com/webhook/surge-media
NUXT_ALERTS_WEBHOOK_SECRET=whsec_…
```

Générez le secret ainsi :

```bash
node -e "console.log('whsec_' + require('node:crypto').randomBytes(32).toString('base64'))"
```

Les messages sont signés comme les [webhooks de projet](../webhooks/), au format [Standard Webhooks](https://www.standardwebhooks.com/) : `ops.alert.opened` à l’ouverture et à chaque rappel, `ops.alert.resolved` à la fin, `ops.alert.test` pour un essai. L’adresse peut appartenir à votre réseau interne.

Slack, Discord ou Teams attendent leur propre format. Un court relais suffit, car chaque message contient une phrase prête à recopier, en français et en anglais :

```ts
import { verifyWebhook, type SurgeOpsEvent } from '@surge-media/client/server'

export async function POST(request: Request) {
  const event = await verifyWebhook<SurgeOpsEvent>({
    body: await request.text(),
    headers: request.headers,
    secret: process.env.SURGE_MEDIA_ALERTS_SECRET!,
  })
  await fetch(process.env.SLACK_WEBHOOK_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: event.data.message.fr }),
  })
  return new Response(null, { status: 204 })
}
```

### Vérifier que tout arrive

**Réglages › Supervision** montre les alertes ouvertes, les dernières résolues et qui est prévenu. **Envoyer un message d’essai** écrit à votre adresse et au webhook, puis indique le résultat de chacun.

### Clés et jetons bientôt expirés

Quand une clé secrète ou un jeton personnel arrive à échéance, les propriétaires du projet ou le titulaire du jeton reçoivent un e-mail 7 jours avant, puis la veille. Aucun abonnement n’est nécessaire.

## Métriques Prometheus

Avec `NUXT_METRICS_TOKEN`, `GET /metrics` expose les requêtes et leurs durées, le volume servi, les files de traitement, le stockage, la mémoire et les alertes ouvertes (`surgemedia_alert_active`). Le dépôt fournit une [configuration Prometheus, des règles d’alerte et un tableau de bord Grafana](https://github.com/mahmoud-nb/surge-media/tree/main/docker/monitoring).

## Journaux

Les journaux sortent sur la sortie standard. Avec `NUXT_LOG_FORMAT=json`, chaque ligne est un objet JSON avec un code stable (`event`), que Loki, Datadog ou Elastic peuvent filtrer. Ils ne contiennent ni adresse e-mail, ni adresse IP de visiteur, ni nom de fichier.

Pour alerter depuis votre outil de journaux plutôt que par e-mail, filtrez `ops.alert.opened` :

```text
{service_name="surge-media"} | json | event="ops.alert.opened"
```

## Traces OpenTelemetry

Une trace montre où passe le temps d’une requête ou d’une vidéo : base de données, stockage, transformation d’image, ffmpeg. Elles sont coupées par défaut. Pour les envoyer à votre collecteur (Tempo, Jaeger ou un service compatible OTLP) :

```bash
NUXT_TRACING_ENABLED=on
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Les traces quittent votre installation. Elles ne contiennent ni adresse IP, ni e-mail, ni nom de fichier, ni adresse demandée, mais gardent des identifiants internes et le texte des requêtes SQL, sans leurs valeurs.

## Pour aller plus loin

Le [guide d’installation](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#14-health-checks-and-monitoring) (en anglais) décrit chaque variable, la liste des métriques, le format des messages et un exemple complet avec Grafana, Loki et Tempo.
