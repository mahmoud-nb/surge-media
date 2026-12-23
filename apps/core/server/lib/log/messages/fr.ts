/**
 * Messages du journal du serveur, en français : un par code d'événement (`event`). Le code est une interface
 * publique (setup.md § 14.2) : le renommer casse les filtres des exploitants. `{nom}` : champ du même nom, fourni par
 * l'appel. Une phrase, terminée par un point ; quand une erreur la suit, le format texte remplace le point par « : ».
 */
export const fr = {
  // ─── Serveur, requêtes ──────────────────────────────────────────────────────
  'server.listen.port_busy': 'Port {port} déjà utilisé (autre application, ou SurgeMedia déjà lancé) : arrêt. Libérez-le ou choisissez un autre port : variable PORT ; avec la CLI, --port ; avec Docker, changez le port publié (ex. -p 127.0.0.1:8080:3000, ou SURGE_MEDIA_PORT avec Compose).',
  'server.listen.worker_port_busy': 'Port {port} déjà utilisé (autre application, ou SurgeMedia déjà lancé) : arrêt. Libérez-le ou choisissez un autre port : variable PORT ; avec la CLI, --port ou WORKER_PORT ; avec Docker, changez le port publié (ex. -p 127.0.0.1:8080:3000, ou SURGE_MEDIA_PORT avec Compose).',
  'server.listen.port_denied': 'Port {port} interdit sans droits d\'administrateur (ports inférieurs à 1024 sous Linux et macOS) : arrêt. Choisissez un port à partir de 1024, derrière un mandataire inverse pour les ports 80 et 443.',
  'server.listen.failed': 'Écoute impossible sur {address} ({code}) : arrêt. Vérifiez HOST (ou NITRO_HOST) et PORT.',
  'http.request': '{method} {route} {status} ({durationMs} ms).',
  'http.unhandled': 'Erreur inattendue pendant la requête {method} {path}.',
  'api.request.failed': 'API v1 : erreur inattendue (requête {requestId}).',
  'api.openapi.problem': 'OpenAPI — {problem}.',

  // ─── Configuration ──────────────────────────────────────────────────────────
  'config.value.unknown': '{name} : valeur « {value} » inconnue ({allowed}), « {fallback} » utilisé.',
  'config.value.ignored': '{name} : valeur « {value} » inconnue ({allowed}), ignorée.',
  'config.integer.invalid': '{name} : valeur « {value} » invalide (entier de {min} à {max}), {fallback} utilisé.',
  'config.number.invalid': '{name} : valeur « {value} » invalide (nombre de {min} à {max}), {fallback} utilisé.',
  'config.flag.invalid': '{name} : valeur « {value} » invalide (on ou off), « {fallback} » utilisé.',
  'config.timezone.unknown': '{name} : fuseau « {value} » inconnu, UTC retenu.',
  'config.address.invalid': '{name} : « {value} » n\'est ni une adresse IP, ni une plage CIDR, ni loopback / private (ignoré).',
  'config.upload_size.invalid': 'Limite d\'envoi {kind} invalide ({value}) : {fallback} octets.',
  'config.upload_size.capped': 'Limite d\'envoi {kind} ramenée au plafond de {max} octets (Media.size, entier 32 bits).',
  'config.site_url.missing': 'NUXT_SITE_URL non défini : les URL absolues sont déduites de chaque requête. Définissez l\'URL publique de l\'installation (ex. https://media.example.com).',

  // ─── Comptes, accès ─────────────────────────────────────────────────────────
  'account.none': 'Aucun utilisateur : définissez NUXT_BOOTSTRAP_ADMIN_EMAIL et NUXT_BOOTSTRAP_ADMIN_PASSWORD pour la première connexion.',
  'account.bootstrap.leftover': 'Un compte existe déjà : supprimez NUXT_BOOTSTRAP_ADMIN_EMAIL et NUXT_BOOTSTRAP_ADMIN_PASSWORD de l\'environnement.',
  'account.bootstrap.refused': 'Amorçage refusé : NUXT_BOOTSTRAP_ADMIN_PASSWORD doit contenir au moins {min} caractères.',
  'account.mfa.unreadable': 'Double authentification : secret du compte {userId} illisible ({reason}). Vérifiez NUXT_MFA_ENCRYPTION_KEY ; en dernier recours : surge-media user mfa-reset.',
  'credential.last_used.failed': 'Dernière utilisation d\'un identifiant non enregistrée.',
  'delegated_token.quota.failed': 'Compteur d\'envois d\'un jeton délégué non libéré.',
  'delegated_token.purge.failed': 'Purge des compteurs de jetons délégués impossible.',
  'audit.write.failed': 'Journal d\'audit : échec de l\'enregistrement de « {action} ».',
  'license.clock.unreadable': 'Licence : heure du serveur de base illisible, ignorée.',

  // ─── E-mails ────────────────────────────────────────────────────────────────
  'mail.password_link.failed': 'Envoi d\'e-mail impossible (lien de mot de passe, compte {userId}).',
  'mail.mfa_notice.failed': 'Envoi d\'e-mail impossible (double authentification, compte {userId}).',
  'mail.webhook_disabled.failed': 'Envoi d\'e-mail impossible (webhook désactivé, compte {userId}).',
  'mail.stats_report.retry': 'Rapport mensuel non envoyé (compte {userId}), nouvel essai dans une heure.',
  'mail.stats_report.failed': 'Rapport mensuel non envoyé (compte {userId}), abandon après {attempts} essais.',
  'mail.ops_alert.failed': 'Alerte d\'exploitation non envoyée par e-mail (compte {userId}).',
  'mail.credential_expiring.failed': 'Échéance d\'un identifiant d\'API : e-mail non envoyé (compte {userId}).',

  // ─── Base de données, caches, tâches de fond ────────────────────────────────
  'database.sqlite.notice': 'Base SQLite : adaptée à un seul serveur et à un trafic modéré (chaque accès à la base bloque le processus). Pour un trafic soutenu ou plusieurs processus, préférez PostgreSQL ou MySQL ; le tableau de bord signale une base sous pression.',
  'database.sqlite.pressure': 'Base SQLite sous pression (15 dernières minutes) : {busy} attente(s) de verrou dépassée(s), {slow} opération(s) de plus de {slowMs} ms, {loadedMinutes} minute(s) passée(s) surtout dans la base (pointes : {peakRequests} requêtes/s, {peakWrites} écritures/s). Pour un trafic soutenu ou plusieurs processus, passez à PostgreSQL ou MySQL.',
  'database.sqlite.wal_refused': 'SQLite : mode WAL refusé (mode « {mode} » conservé) : les lectures attendront les écritures. Base sur un disque local requise.',
  'database.sqlite.wal_failed': 'SQLite : mode WAL non activé (base occupée ?), le mode par défaut reste utilisé.',
  'cache.revision.failed': 'Révision de cache « {scope} » non incrémentée.',
  'search.index.done': 'Recherche : {count} média(s) indexé(s).',
  'search.index.failed': 'Indexation de la recherche impossible.',
  'transform.variants.done': 'Transformations : {count} aperçu(s) repris.',
  'transform.variants.failed': 'Reprise des aperçus impossible.',

  // ─── Statistiques ───────────────────────────────────────────────────────────
  'stats.media.overflow': 'Statistiques : plus de 50 000 médias distincts servis en un quart d\'heure, {requests} requête(s) comptée(s) dans les totaux de l\'espace seulement.',
  'stats.write.retry': 'Statistiques : écriture des compteurs impossible, nouvel essai au prochain vidage.',
  'stats.write.dropped': 'Statistiques : écriture des compteurs impossible ({batches} lot(s) abandonné(s) après trois essais).',
  'stats.flush.failed': 'Statistiques : vidage impossible.',
  'stats.maintenance.failed': 'Maintenance des statistiques impossible.',
  'stats.reports.failed': 'Rapports mensuels des statistiques impossibles.',
  'stats.geoip.missing': 'NUXT_ANALYTICS_GEOIP_DB : fichier introuvable ({file}), pays non comptés.',
  'stats.geoip.missing_kept': 'NUXT_ANALYTICS_GEOIP_DB : fichier introuvable ({file}), la base déjà chargée reste utilisée.',
  'stats.geoip.unreadable': 'NUXT_ANALYTICS_GEOIP_DB : base illisible ({reason}), pays non comptés.',
  'stats.geoip.unreadable_kept': 'NUXT_ANALYTICS_GEOIP_DB : base illisible ({reason}), la précédente reste utilisée.',

  // ─── Médias, stockage, diffusion ────────────────────────────────────────────
  'media.audio.kept': 'Son gardé tel qu\'envoyé (préparation impossible : {reason}).',
  'media.video.kept': 'Vidéo gardée telle qu\'envoyée (préparation impossible : {reason}).',
  'media.cover.failed': 'Pochette du son {mediaId} non reprise comme affiche.',
  'media.preview.failed': 'Aperçu du média {mediaId} non pré-généré.',
  'media.placeholder.failed': 'Aperçu de chargement du média {mediaId} non calculé.',
  'media.placeholders.pending': 'Aperçus de chargement : {count} média(s) à reprendre en tâche de fond.',
  'media.placeholders.done': 'Aperçus de chargement : {count} calculé(s).',
  'media.placeholders.incomplete': 'Aperçus de chargement : {count} calculé(s), {failed} en échec (repris au prochain démarrage).',
  'media.placeholders.failed': 'Reprise des aperçus de chargement impossible.',
  'media.copy.processing_failed': 'Traitement du média {mediaId} non repris par sa copie {copyId}.',
  'media.copy.rendition_failed': 'Rendu {rendition} du média {mediaId} non copié vers {copyId}.',
  'media.copy.stream_failed': 'Paquet de streaming {protocol} du média {mediaId} non copié vers {copyId}.',
  'media.copy.poster_failed': 'Affiche du média {mediaId} non copiée vers {copyId}.',
  'media.copy.track_failed': 'Piste {trackId} non copiée vers le média {copyId}.',
  'storage.cleanup.failed': 'Fichiers remplacés du média {mediaId} non supprimés du stockage ({target}).',
  'storage.delete.failed': 'Fichiers du média {mediaId} non supprimés du stockage.',
  'upload.temp.failed': 'Fichier temporaire non supprimé ({directory}).',
  'delivery.file.missing': 'Diffusion : fichier absent du stockage : {storageKey}.',
  'delivery.file.truncated': 'Diffusion : fichier tronqué ({received} octets lus sur {expected}) : {storageKey}.',
  'delivery.file.interrupted': 'Diffusion : lecture interrompue : {storageKey}.',

  // ─── Traitement des vidéos ──────────────────────────────────────────────────
  'video.runner.started': 'Traitement des vidéos et des sons actif ({mode}, ffmpeg {ffmpeg}, {concurrency} tâche(s) à la fois, {threads} fil(s)).',
  'video.runner.resumed': 'Traitement des vidéos et des sons repris ({mode}, ffmpeg {ffmpeg}, {concurrency} tâche(s) à la fois, {threads} fil(s)).',
  'video.runner.halted': 'Traitement des vidéos et des sons arrêté sur ce processus : ffmpeg introuvable ou inutilisable. La tâche {jobId} est rendue à la file.',
  'video.runner.stopped': 'Traitement des vidéos et des sons arrêté sur ce processus : nouvelle détection de ffmpeg chaque minute.',
  'video.runner.failed': 'Traitement des vidéos et des sons en erreur.',
  'video.runner.disabled': 'Traitement des vidéos et des sons désactivé : {problems}. Voir NUXT_FFMPEG_PATH, NUXT_FFPROBE_PATH.',
  'video.worker.idle': 'NUXT_SERVER_ROLE=worker avec NUXT_VIDEO_PROCESSING=off : ce processus n\'a aucune tâche à exécuter.',
  'video.worker.storage_not_shared': 'Processus de travail : fichiers des médias introuvables dans le stockage configuré (NUXT_MEDIA_STORAGE_*). Le stockage doit être partagé avec le serveur web (S3, ou disque monté au même endroit) : traitement des vidéos et des sons non démarré.',
  'video.worker.presence_failed': 'Présence du processus de travail non écrite.',
  'video.worker.removal_failed': 'Présence du processus de travail non effacée.',
  'video.status.failed': 'État du traitement des vidéos et des sons illisible.',
  'video.jobs.recreated': 'Traitement des vidéos et des sons : {count} tâche(s) recréée(s) (médias en attente sans tâche).',
  'video.temp.cleaned': 'Traitement des vidéos et des sons : {count} dossier(s) temporaire(s) abandonné(s) supprimé(s).',
  'video.temp.failed': 'Dossier temporaire de la tâche {jobId} non supprimé.',
  'video.job.retry': 'Tâche de traitement {jobId} (média {mediaId}) : {code} — {detail} (nouvel essai différé).',
  'video.job.failed': 'Tâche de traitement {jobId} (média {mediaId}) : {code} — {detail} (échec définitif).',
  'video.job.lease_expired': 'Tâche de traitement {jobId} (média {mediaId}) : bail expiré, remise en file.',
  'video.job.lease_lost': 'Tâche de traitement {jobId} (média {mediaId}) : bail expiré, échec définitif.',
  'video.job.internal_error': 'Traitement des vidéos et des sons, erreur interne.',
  'video.job.progress_failed': 'Avancement de la tâche {jobId} non enregistré.',
  'video.job.settle_failed': 'Fin de la tâche de traitement {jobId} non enregistrée.',
  'video.stream.failed': 'Streaming du média {mediaId} non produit : {code} — {detail}.',
  'video.poster.failed': 'Affiche du média {mediaId} non extraite.',

  // ─── Webhooks ───────────────────────────────────────────────────────────────
  'webhook.events.failed': 'Webhooks : événements non enregistrés.',
  'webhook.queue.failed': 'Webhooks : lecture de la file impossible.',
  'webhook.delivery.failed': 'Webhooks : livraison {deliveryId} en erreur.',
  'webhook.delivery.send_failed': 'Webhooks : envoi de la livraison {deliveryId} impossible.',
  'webhook.disabled.failed': 'Webhooks : suites de la désactivation de {endpointId} non faites.',

  // ─── Traces ─────────────────────────────────────────────────────────────────
  'tracing.started': 'Traces OpenTelemetry envoyées à {endpoint}.',
  'tracing.endpoint.missing': 'Traces coupées : NUXT_TRACING_ENABLED est actif, mais OTEL_EXPORTER_OTLP_ENDPOINT n\'est pas défini.',
  'tracing.endpoint.invalid': 'Traces coupées : OTEL_EXPORTER_OTLP_ENDPOINT (ou …_TRACES_ENDPOINT) n\'est pas une adresse http ou https.',
  'tracing.protocol.unsupported': 'OTEL_EXPORTER_OTLP_PROTOCOL : « {protocol} » non pris en charge, les traces partent en http/json. Passez par un OpenTelemetry Collector si votre service ne l\'accepte pas.',
  'tracing.spans.dropped': 'Traces : {count} opération(s) abandonnée(s) ({reason}).',

  // ─── Alertes d'exploitation ─────────────────────────────────────────────────
  'ops.alert.opened': 'Alerte ouverte : {alert}.',
  'ops.alert.resolved': 'Alerte résolue : {alert} (ouverte pendant {durationMinutes} min).',
  'ops.alerts.failed': 'Alertes d\'exploitation : évaluation impossible.',
  'ops.webhook.url_invalid': 'NUXT_ALERTS_WEBHOOK_URL n\'est pas une adresse http ou https : aucune alerte envoyée par webhook.',
  'ops.webhook.secret_missing': 'NUXT_ALERTS_WEBHOOK_URL est défini sans NUXT_ALERTS_WEBHOOK_SECRET : aucune alerte envoyée par webhook.',
  'ops.webhook.secret_invalid': 'NUXT_ALERTS_WEBHOOK_SECRET doit contenir au moins {min} octets en base64 : aucune alerte envoyée par webhook.',
  'ops.webhook.failed': 'Webhook d\'exploitation : alerte {alert} non remise ({reason}).',

  // ─── Mode démo ──────────────────────────────────────────────────────────────
  'demo.login': 'Démo : connexion ({userRole}).',
  'demo.legal.incomplete': 'Démo : informations légales incomplètes ({missing}) ; les pages légales les signalent comme manquantes.',
  'demo.legal.missing': 'Démo : informations légales incomplètes ({missing}) ; pages /legal, /privacy et /terms non servies.',
  'demo.media_url.other_site': 'Démo : NUXT_MEDIA_PUBLIC_URL désigne un autre site ; le cookie de session n\'y est pas envoyé et les médias des visiteurs y restent invisibles.',
  'demo.accounts.unreadable': 'NUXT_DEMO_ACCOUNTS : JSON illisible.',
  'demo.accounts.not_array': 'NUXT_DEMO_ACCOUNTS : un tableau JSON est attendu.',
  'demo.accounts.ignored': 'NUXT_DEMO_ACCOUNTS : {count} entrée(s) ignorée(s).',
  'demo.reference.missing': 'Démo : aucun instantané de référence (surge-media demo snapshot) ; le contenu existant au démarrage est protégé.',
  'demo.reset.scheduled': 'Démo : remise à zéro prévue le {at} (toutes les {intervalMinutes} min).',
  'demo.reset.skipped': 'Démo : heure de la remise à zéro (développement : le serveur n\'est pas arrêté).',
  'demo.reset.started': 'Démo : remise à zéro, arrêt du serveur.',
} as const satisfies Record<string, string>
