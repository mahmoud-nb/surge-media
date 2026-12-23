---
question: "Comment superviser une instance ?"
order: 6
status: available
keywords: ["supervision","monitoring","healthcheck","sonde","métriques","prometheus","grafana","logs","journaux","json","loki","alertes","opentelemetry","traces"]
related:
  - label: "Guide de la supervision"
    href: "/guides/monitoring/"
  - label: "Guide d’installation, supervision (en anglais)"
    href: "https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#14-health-checks-and-monitoring"
  - label: "Guide des statistiques"
    href: "/guides/statistics/"
---
La sonde `/api/health` vérifie la base, le stockage et le traitement d’images, et indique l’état de la file des vidéos et des sons ; l’image Docker s’en sert comme `HEALTHCHECK`. Les journaux sortent sur la sortie standard, en texte ou en JSON (`NUXT_LOG_FORMAT=json`) : une ligne par événement, avec un code stable que votre collecteur (Loki, Datadog, Elastic) peut filtrer, en français ou en anglais. Ils ne contiennent ni adresse e-mail ni adresse IP de visiteur.

`GET /metrics` expose des métriques au format Prometheus, protégées par un jeton (`NUXT_METRICS_TOKEN`) : requêtes et durées par zone (diffusion, API, administration), volume servi, file des images, tâches vidéo et audio, stockage, pression sur SQLite, délai de la boucle d’événements, mémoire et processeur. Le dépôt fournit une configuration Prometheus, des règles d’alerte et un tableau de bord Grafana d’exemple.

Le serveur se surveille aussi lui-même. Chaque minute, il vérifie le disque, le stockage, la base, le traitement des vidéos et des sons, les webhooks, les erreurs 5xx et la licence, et prévient les administrateurs abonnés par e-mail, ou votre outil par webhook signé : à l’ouverture, chaque jour tant que le problème dure, puis quand il est réglé. Un serveur arrêté ne prévient personne : gardez une sonde externe sur `/api/health`. Pour chercher la cause d’une lenteur, il peut envoyer des traces OpenTelemetry à votre collecteur (coupées par défaut).

Le tableau de bord de l’administration signale les points d’attention : clés qui expirent, base SQLite sous pression, traitement des vidéos et des sons arrêté, webhooks désactivés après des échecs répétés (leurs propriétaires reçoivent aussi un e-mail). La page Statistiques montre ce que le serveur diffuse, et chaque clé d’API ou jeton personnel affiche ses appels des 7 derniers jours. Les chiffres s’exportent en CSV, et chaque compte peut recevoir un rapport mensuel par e-mail.
