#!/bin/sh
# SurgeMedia — point d'entrée de l'image Docker (setup.md, § 4.4).
#
#   server   (défaut) applique les migrations en attente puis lance le serveur web
#            (SURGE_MEDIA_MIGRATE=false : sans migration, par exemple pour une instance de plus) ;
#            mode démo : restaure d'abord l'instantané SURGE_MEDIA_DEMO_SNAPSHOT (docker/compose.demo.yaml)
#   worker   processus de travail du traitement des vidéos (NUXT_VIDEO_PROCESSING=external)
#   migrate  applique les migrations en attente puis s'arrête
#   …        toute autre commande est exécutée telle quelle (ex. : sh)
#
# Messages en français, ou en anglais avec SURGE_MEDIA_LANG=en ; au format JSON avec NUXT_LOG_FORMAT=json, comme ceux
# du serveur (.claude/architecture-supervision.md § 3).
set -eu

# /app : dossier de l'installation (données dans /app/data) ; le paquet npm est installé dans node_modules.
APP_DIR=/app
PACKAGE_DIR="$APP_DIR/node_modules/@surge-media/core"
SERVER="$PACKAGE_DIR/.output/server/index.mjs"
PRISMA="$APP_DIR/node_modules/prisma/build/index.js"
SECRETS_DIR="${SURGE_MEDIA_SECRETS_DIR:-$APP_DIR/data/secrets}"

case "${NUXT_LOG_FORMAT:-text}" in
  json | JSON) LOG_JSON=true ;;
  *) LOG_JSON=false ;;
esac

# Lignes de l'entrée standard vers la sortie d'erreur : telles quelles, ou une ligne JSON chacune.
# log_lines niveau événement [préfixe du format texte]
log_lines() {
  if [ "$LOG_JSON" = true ]; then
    # Caractères de commande retirés, barre oblique inverse et guillemet échappés : JSON toujours valide.
    tr '\011' ' ' | tr -d '\000-\010\013-\037' | sed -e '/^[[:space:]]*$/d' -e 's/\\/\\\\/g' -e 's/"/\\"/g' | while IFS= read -r line; do
      printf '{"time":"%s","level":"%s","event":"%s","msg":"%s","service":"surge-media"}\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "$line"
    done >&2
  else
    sed "s/^/${3:-}/" >&2
  fi
}

localized() {
  case "${SURGE_MEDIA_LANG:-fr}" in
    en*) printf '%s\n' "$2" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# say "texte français" "English text" ; complain : la même chose, au niveau erreur.
say() { localized "$1" "$2" | log_lines info container.step '[surge-media] '; }
complain() { localized "$1" "$2" | log_lines error container.failed '[surge-media] '; }

# Variables sensibles lisibles dans un fichier (secrets Docker) : NOM_FILE=/run/secrets/…
load_file_variables() {
  for name in DATABASE_URL NUXT_APP_SECRET NUXT_SESSION_PASSWORD NUXT_MEDIA_SIGNING_SECRET NUXT_MEDIA_PREVIOUS_SIGNING_SECRET \
    NUXT_MEDIA_STORAGE_S3_ACCESS_KEY_ID NUXT_MEDIA_STORAGE_S3_SECRET_ACCESS_KEY NUXT_SMTP_PASSWORD \
    NUXT_BOOTSTRAP_ADMIN_PASSWORD NUXT_MFA_ENCRYPTION_KEY NUXT_SSO_CLIENT_SECRET NUXT_LICENSE_KEY NUXT_METRICS_TOKEN \
    OTEL_EXPORTER_OTLP_HEADERS NUXT_ALERTS_WEBHOOK_SECRET; do
    eval "file=\${${name}_FILE:-}"
    [ -n "$file" ] || continue
    eval "current=\${${name}:-}"
    if [ -n "$current" ]; then
      say "$name et ${name}_FILE sont tous deux définis : ${name}_FILE est ignoré." \
        "$name and ${name}_FILE are both set: ${name}_FILE is ignored."
    elif [ -r "$file" ]; then
      export "$name=$(cat "$file")"
    else
      complain "${name}_FILE : fichier illisible ($file)." "${name}_FILE: unreadable file ($file)."
      exit 1
    fi
    unset "${name}_FILE"
  done
}

# DATABASE_PROVIDER déduit de DATABASE_URL s'il manque (postgres://, mysql://, file:), sinon SQLite.
detect_provider() {
  if [ -z "${DATABASE_PROVIDER:-}" ] && [ -n "${DATABASE_URL:-}" ]; then
    case "$DATABASE_URL" in
      postgres://* | postgresql://*) DATABASE_PROVIDER=postgresql ;;
      mysql://*) DATABASE_PROVIDER=mysql ;;
      file:*) DATABASE_PROVIDER=sqlite ;;
    esac
  fi
  export DATABASE_PROVIDER="${DATABASE_PROVIDER:-sqlite}"
  case "$DATABASE_PROVIDER" in
    sqlite | postgresql | mysql) ;;
    *)
      complain "DATABASE_PROVIDER=\"$DATABASE_PROVIDER\" n'est pas supporté (sqlite, postgresql ou mysql)." \
        "DATABASE_PROVIDER=\"$DATABASE_PROVIDER\" is not supported (sqlite, postgresql or mysql)."
      exit 1
      ;;
  esac
}

# Secret absent de l'environnement : lu dans le volume, ou généré une fois et conservé (jamais remplacé :
# cela déconnecterait tout le monde ou invaliderait les liens signés déjà partagés).
ensure_secret() {
  name=$1
  eval "current=\${${name}:-}"
  [ -z "$current" ] || return 0
  file="$SECRETS_DIR/$name"
  if [ ! -s "$file" ]; then
    if ! (umask 077 && mkdir -p "$SECRETS_DIR") 2>/dev/null; then
      complain "Impossible d'écrire $SECRETS_DIR : définissez $name, ou rendez le volume accessible à l'utilisateur 1000." \
        "Cannot write $SECRETS_DIR: set $name, or make the volume writable by user 1000."
      exit 1
    fi
    tmp="$file.$$"
    (umask 077 && node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" >"$tmp")
    # Création atomique : si un autre conteneur l'a créé entre-temps, sa valeur est conservée.
    if ln "$tmp" "$file" 2>/dev/null; then
      say "$name généré et conservé dans $file (à sauvegarder avec les données)." \
        "$name generated and kept in $file (back it up with your data)."
    fi
    rm -f "$tmp"
  fi
  export "$name=$(cat "$file")"
}

# nuxt-auth-utils 0.6 ignore NUXT_SESSION_PASSWORD : sa valeur devient NUXT_APP_SECRET (variable ou fichier conservé
# dans le volume), sans nouveau secret. Les liens signés dérivés restent valables ; les utilisateurs se reconnectent une fois.
migrate_legacy_secrets() {
  if [ -z "${NUXT_APP_SECRET:-}" ]; then
    if [ -n "${NUXT_SESSION_PASSWORD:-}" ]; then
      export NUXT_APP_SECRET="$NUXT_SESSION_PASSWORD"
      say "NUXT_SESSION_PASSWORD est obsolète : sa valeur sert de NUXT_APP_SECRET. Renommez la variable." \
        "NUXT_SESSION_PASSWORD is obsolete: its value is used as NUXT_APP_SECRET. Rename the variable."
    elif [ -s "$SECRETS_DIR/NUXT_SESSION_PASSWORD" ] && [ ! -e "$SECRETS_DIR/NUXT_APP_SECRET" ]; then
      if mv "$SECRETS_DIR/NUXT_SESSION_PASSWORD" "$SECRETS_DIR/NUXT_APP_SECRET" 2>/dev/null; then
        say "Secret NUXT_SESSION_PASSWORD renommé en NUXT_APP_SECRET dans $SECRETS_DIR (même valeur)." \
          "Secret NUXT_SESSION_PASSWORD renamed to NUXT_APP_SECRET in $SECRETS_DIR (same value)."
      fi
    fi
  fi
  unset NUXT_SESSION_PASSWORD
}

migrate() {
  # Prisma est lancé depuis le paquet (prisma.config.ts, migrations du fournisseur) : un chemin SQLite relatif
  # l'est au dossier de l'installation, comme pour le serveur, d'où une URL absolue.
  url="${DATABASE_URL:-}"
  if [ "$DATABASE_PROVIDER" = sqlite ]; then
    path="${DATABASE_URL:-file:./data/surge-media.db}"
    path="${path#file:}"
    path="${path#//}"
    path="${path%%\?*}"
    case "$path" in
      /*) ;;
      *) path="$APP_DIR/${path#./}" ;;
    esac
    # SQLite crée le fichier, pas ses dossiers parents.
    mkdir -p "$(dirname "$path")"
    url="file:$path"
  fi
  say "Migrations de la base ($DATABASE_PROVIDER)…" "Database migrations ($DATABASE_PROVIDER)…"
  attempt=1
  while :; do
    if output=$(cd "$PACKAGE_DIR" && DATABASE_URL="$url" node "$PRISMA" migrate deploy \
      --schema "server/generated/schemas/$DATABASE_PROVIDER.prisma" 2>&1); then
      printf '%s\n' "$output" | grep -E '^(Applying migration|No pending migrations)' | log_lines info container.migration || true
      return 0
    fi
    # P1001 : base injoignable (encore en cours de démarrage ?) : nouvel essai, 20 au plus, toutes les 3 s.
    if printf '%s' "$output" | grep -q 'P1001' && [ "$attempt" -lt 20 ]; then
      say "Base injoignable, nouvel essai dans 3 s ($attempt/20)…" "Database unreachable, retrying in 3 s ($attempt/20)…"
      attempt=$((attempt + 1))
      sleep 3
      continue
    fi
    printf '%s\n' "$output" | log_lines error container.migration
    # Mêmes textes dans cli/database.ts (DATABASE_TLS_ERROR).
    if printf '%s' "$output" | grep -qE 'P1011|Client asked for SSL|insecure transport'; then
      complain "Connexion chiffrée (TLS) à la base refusée : certificat non reconnu, nom d'hôte différent, ou TLS absent de la base ou de DATABASE_URL (setup.md, § 8.1)." \
        "Encrypted (TLS) connection to the database refused: unknown certificate, different host name, or TLS missing from the database or from DATABASE_URL (setup.md, § 8.1)."
    fi
    complain "Échec des migrations." "Migrations failed."
    exit 1
  done
}

# Mode démo (docker/compose.demo.yaml) : l'instantané de référence est restauré à chaque démarrage, avant les
# migrations ; le serveur s'arrête de lui-même à l'heure de la remise à zéro et Docker le relance. Exige
# NUXT_DEMO_MODE=true ; la CLI refuse en plus de remplacer une base qui ne vient pas d'un instantané de démo.
restore_demo_snapshot() {
  snapshot="${SURGE_MEDIA_DEMO_SNAPSHOT:-}"
  [ -n "$snapshot" ] || return 0
  if [ "${NUXT_DEMO_MODE:-false}" != true ]; then
    complain "SURGE_MEDIA_DEMO_SNAPSHOT exige NUXT_DEMO_MODE=true : rien n'est restauré, le serveur ne démarre pas." \
      "SURGE_MEDIA_DEMO_SNAPSHOT requires NUXT_DEMO_MODE=true: nothing is restored, the server does not start."
    exit 1
  fi
  case "${SURGE_MEDIA_LANG:-fr}" in
    en*) lang=en ;;
    *) lang=fr ;;
  esac
  node "$PACKAGE_DIR/dist/cli/index.mjs" demo restore --from "$snapshot" --yes --cwd "$APP_DIR" --lang "$lang" || exit 1
}

cd "$APP_DIR"
command="${1:-server}"
case "$command" in
  server | worker | migrate) if [ $# -gt 0 ]; then shift; fi ;;
  *) exec "$@" ;;
esac

load_file_variables
detect_provider

case "$command" in
  migrate)
    migrate
    ;;
  server)
    migrate_legacy_secrets
    ensure_secret NUXT_APP_SECRET
    ensure_secret NUXT_MEDIA_SIGNING_SECRET
    ensure_secret NUXT_MFA_ENCRYPTION_KEY
    restore_demo_snapshot
    if [ "${SURGE_MEDIA_MIGRATE:-true}" != false ]; then migrate; fi
    exec node "$SERVER" "$@"
    ;;
  worker)
    migrate_legacy_secrets
    ensure_secret NUXT_APP_SECRET
    ensure_secret NUXT_MEDIA_SIGNING_SECRET
    ensure_secret NUXT_MFA_ENCRYPTION_KEY
    export NUXT_SERVER_ROLE=worker
    exec node "$SERVER" "$@"
    ;;
esac
