# SurgeMedia — Installation and operations guide

This guide is for the teams who install and run SurgeMedia on their own infrastructure: requirements, installation
with Docker or npm, configuration, reverse proxy, production checklist, backups, updates and troubleshooting.

SurgeMedia is a self-hosted media platform: an administration interface, a REST API for your applications,
on-the-fly image transformations and video delivery. It stores nothing outside your infrastructure and never
contacts its publisher.

- Product overview, API usage and front-end components: [`apps/core/README.md`](apps/core/README.md) and the
  [documentation website](https://mahmoud-nb.github.io/surge-media/).
- Security policy and vulnerability reporting: [`SECURITY.md`](SECURITY.md).
- License: [`LICENSE`](LICENSE) (Business Source License 1.1, summarized in § 19).

> SurgeMedia is in pre-release (0.x). Until 1.0, a minor version may contain breaking changes, always listed in
> the [changelog](apps/core/CHANGELOG.md). Start with a pilot project and read the changelog before each update.

---

## 1. Overview

An installation has up to four parts:

| Part | Role | Required |
| --- | --- | --- |
| Web server | Administration interface (`/admin`), REST API (`/api/v1`), media delivery (`/m/…`), health probe (`/api/health`), Prometheus metrics (`/metrics`, optional) | Yes |
| Database | Users, projects, media metadata, settings, audit log, processing job queue | Yes: SQLite (built in), PostgreSQL, or MySQL/MariaDB |
| Media storage | Original files and generated derivatives | Yes: local disk or any S3-compatible bucket |
| Worker | Runs ffmpeg jobs (videos and audio) outside the web server | Optional (`external` processing mode) |

The same build serves all three databases: switching provider needs no rebuild. Every setting comes from
environment variables, read once at startup.

## 2. Requirements

| Component | Version | Notes |
| --- | --- | --- |
| Operating system | Linux (amd64 or arm64) recommended for production | Windows and macOS work for evaluation; ffmpeg memory limits (`prlimit`) exist on Linux only |
| Docker (Docker method) | A recent Docker Engine with Compose v2 | Images for `linux/amd64` and `linux/arm64` |
| Node.js (npm method) | 24 or later | npm 11 or 12 |
| Database | SQLite (bundled), PostgreSQL, MySQL or MariaDB | Verified with PostgreSQL 17 and MariaDB 11; MySQL 8 is supported but not yet verified |
| Object storage | Optional: AWS S3 or an S3-compatible service (Cloudflare R2, MinIO, Scaleway, OVHcloud, Backblaze B2…) | Verified so far against an S3 emulator; please report any provider issue |
| ffmpeg and ffprobe | 6 or later, with the `libx264` and `aac` encoders | Only for video and audio processing; included in the full Docker image (ffmpeg 7.1) |
| Reverse proxy | nginx, Caddy, Traefik, or a load balancer | Required in production for HTTPS (§ 11) |

**Sizing: starting points, to be measured on your own hardware.** In load tests, one busy server process used
about 570 MB of memory. A 1080p H.264 encode costs about 1.7 CPU-seconds per second of video and 0.4 to
0.75 GiB of memory; adaptive streaming (four renditions in one pass, on by default for videos of 30 s or more
when processing is on) about 2.3 times as much, and 1.4 GiB of memory.

| Profile | CPU | Memory | Disk |
| --- | --- | --- | --- |
| Evaluation, pilot | 1 vCPU | 1 GB | Media + database + temporary space for uploads |
| Production, images only | 2 vCPU | 2 GB | Same, plus derivatives (several small files per image) |
| Production with video and audio processing | 4 vCPU or more | 4 GB + 1.5 GB per concurrent video job | Plus, per processed video, its renditions and streaming package (about 1.4 times the 1080p file), about 1 MB per minute of converted audio, and temporary space per job (§ 10) |

Uploads are written to the system temporary directory (`TMPDIR`) before they reach the storage: plan for
*simultaneous uploads × maximum upload size* of free space there.

## 3. Choosing an installation method

| Method | Best for | Database | Video and audio processing |
| --- | --- | --- | --- |
| Docker Compose, SQLite (`docker/compose.sqlite.yaml`) | One server, moderate traffic, simplest operations | SQLite in the data volume | `off` or `embedded` |
| Docker Compose, PostgreSQL (`docker/compose.postgres.yaml`) | Production with videos, room to grow | PostgreSQL 17 container | `external`, with a worker container |
| npm package (`@surge-media/core`) | Servers without Docker, managed by systemd or pm2 | Any | Any (ffmpeg installed on the host) |

## 4. Installing with Docker

### 4.1 Images

Each release publishes multi-architecture images (amd64, arm64) on GitHub Container Registry:

| Image | Content |
| --- | --- |
| `ghcr.io/mahmoud-nb/surge-media:<version>` (such as `0.1.0`), `:<major>.<minor>`, `:latest` | Full image, with ffmpeg 7.1 (H.264, AAC, SVT-AV1, Opus): video and audio processing available |
| The same tags with `-slim` (`0.1.0-slim`, `latest-slim`) | Without ffmpeg: `NUXT_VIDEO_PROCESSING` must stay `off` |

Both run Debian 13 and Node.js 24 as the non-root user `node` (uid 1000), with `tini` as PID 1 and a built-in
`HEALTHCHECK` on `/api/health`. They contain no package manager (npm, npx, corepack and yarn are removed): run the
CLI with `node node_modules/@surge-media/core/dist/cli/index.mjs`. Pin a version in production rather than `latest`.

Every image is scanned for known vulnerabilities before it is published and carries an SBOM and its build
provenance; each GitHub release also lists the `SHA256SUMS` of the npm package and its CycloneDX SBOM. How to
check them: [`SECURITY.md`](SECURITY.md#supply-chain).

You can also build the image from the repository: `docker build -t surge-media .` (full) or
`docker build --target slim -t surge-media:slim .`.

### 4.2 Quick start

```bash
docker run -d --name surge-media \
  -p 127.0.0.1:3000:3000 \
  -v surge-media-data:/app/data \
  -e NUXT_SITE_URL=https://media.example.com \
  -e NUXT_BOOTSTRAP_ADMIN_EMAIL=you@example.com \
  -e NUXT_BOOTSTRAP_ADMIN_PASSWORD='a-long-unique-password' \
  --stop-timeout 30 \
  ghcr.io/mahmoud-nb/surge-media:latest
```

Then put a reverse proxy with HTTPS in front of `127.0.0.1:3000` (§ 11) and sign in at
`https://media.example.com/login` (§ 6). On first start, the container applies the database migrations and
generates the session and signing secrets in the volume.

For a quick local trial without HTTPS, use `NUXT_SITE_URL=http://localhost:3000` and open
`http://localhost:3000/login` (the secure session cookie is accepted on `localhost` only).

### 4.3 Docker Compose

Ready-made files are in [`docker/`](docker):

```bash
# One container, SQLite, data in a named volume
NUXT_SITE_URL=https://media.example.com docker compose -f docker/compose.sqlite.yaml up -d

# Web server + worker + PostgreSQL 17
POSTGRES_PASSWORD='change-me' NUXT_SITE_URL=https://media.example.com \
  docker compose -f docker/compose.postgres.yaml up -d
```

A third file, `docker/compose.demo.yaml`, runs a public demo instance reset at fixed times (§ 7.11).

Variables can also live in a `docker/.env` file next to the Compose files. Useful ones:

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_SITE_URL` | `http://localhost:<port>` | Public URL of the installation |
| `NUXT_BOOTSTRAP_ADMIN_EMAIL`, `NUXT_BOOTSTRAP_ADMIN_PASSWORD` | — | First administrator (§ 6), to remove afterwards |
| `POSTGRES_PASSWORD` | — (required) | PostgreSQL password (PostgreSQL file only) |
| `SURGE_MEDIA_PORT` | `3000` | Port published on the host, always on `127.0.0.1`; the container listens on 3000 |
| `SURGE_MEDIA_IMAGE` | `ghcr.io/mahmoud-nb/surge-media:latest` | Image to run, for instance a pinned version or a local build |
| `NUXT_VIDEO_PROCESSING` | `off` (SQLite file), `external` (PostgreSQL file) | Video and audio processing mode (§ 10) |

Add any other variable from § 7 to the `environment` section of the services. In the PostgreSQL file, the web
server and the worker share the same variables and the same data volume.

**MySQL or MariaDB:** replace the `postgres` service with, for instance, `mariadb:11`, and set
`DATABASE_URL=mysql://user:password@mariadb:3306/surge_media`. With `mysql:8` up to SurgeMedia 0.6.0, see also § 8.2.

### 4.4 Image commands

The last argument of `docker run`, or `command:` in Compose, selects what the container does:

| Command | Effect |
| --- | --- |
| `server` (default) | Applies pending migrations, then starts the web server on port 3000. In demo mode, first restores the demo snapshot (§ 7.11) |
| `worker` | Video and audio processing worker (`NUXT_VIDEO_PROCESSING=external`): serves `/api/health` and `/metrics` only, never migrates |
| `migrate` | Applies pending migrations, then exits |
| anything else | Executed as is (`sh`, `node -v`…) |

When the database is not reachable yet (database container still starting), migrations are retried 20 times,
3 seconds apart; after that the container stops with exit code 1 and Prisma's output.

### 4.5 Data volume and secrets

`/app/data` holds the SQLite database (`surge-media.db` with its `-wal` and `-shm` files), locally stored media
(`media/`) and generated secrets (`secrets/`). Keep it on a volume and back it up as a whole (§ 15).

- A host directory mounted on `/app/data` must belong to uid 1000: `chown -R 1000:1000 <directory>`.
- The image reads no `.env` file: pass variables with `-e`, `--env-file` or Compose.
- `NUXT_APP_SECRET`, `NUXT_MEDIA_SIGNING_SECRET` and `NUXT_MFA_ENCRYPTION_KEY`, when not provided, are generated
  on first start and stored in `secrets/` (mode `0600`), then never replaced. Containers on different volumes or hosts must receive
  the same values explicitly.
- Sensitive variables can be read from files (Docker or Kubernetes secrets) with the `_FILE` suffix:
  `DATABASE_URL`, `NUXT_APP_SECRET`, `NUXT_MEDIA_SIGNING_SECRET`, `NUXT_MEDIA_PREVIOUS_SIGNING_SECRET`,
  `NUXT_MEDIA_STORAGE_S3_ACCESS_KEY_ID`, `NUXT_MEDIA_STORAGE_S3_SECRET_ACCESS_KEY`, `NUXT_SMTP_PASSWORD`,
  `NUXT_BOOTSTRAP_ADMIN_PASSWORD`, `NUXT_MFA_ENCRYPTION_KEY`, `NUXT_SSO_CLIENT_SECRET`, `NUXT_LICENSE_KEY`,
  `NUXT_METRICS_TOKEN`, `OTEL_EXPORTER_OTLP_HEADERS`, `NUXT_ALERTS_WEBHOOK_SECRET`. Example:
  `NUXT_SMTP_PASSWORD_FILE=/run/secrets/smtp_password`.
- Allow 30 seconds for shutdown (`--stop-timeout 30`, `stop_grace_period: 30s`) so a running job is
  handed back to the queue cleanly.

## 5. Installing with the npm package

### 5.1 Install and initialise

Create the directory that will hold the configuration (`.env`) and the data (`data/`), then install the package
there:

```bash
mkdir -p /opt/surge-media && cd /opt/surge-media
npm install @surge-media/core
```

With **npm 12 or later**, dependency install scripts only run once approved. SQLite needs the native module of
`better-sqlite3` (PostgreSQL and MySQL do not):

```bash
npm install-scripts approve better-sqlite3 @prisma/engines prisma
npm rebuild better-sqlite3 @prisma/engines
```

Initialize the installation:

```bash
npx surge-media init
```

`init` asks for the database (SQLite by default), the web server port (3000, or the next free port) and the
public URL, writes `.env`, applies the migrations and generates the session, signing and two-factor encryption secrets.
It then reminds you of the license terms and asks how the instance will be used (evaluation, Community production or
production under a commercial license, § 7.10): a statement you can skip with "Later", never a blocker, and nothing
is sent. Non-interactive form:

```bash
npx surge-media init --yes --provider postgresql \
  --url 'postgresql://surge:password@db.internal:5432/surge_media' \
  --port 3000 --site-url https://media.example.com --usage community
```

Add the first administrator to `.env` (§ 6), then start the server:

```bash
npx surge-media start        # listens on PORT (3000 by default)
```

### 5.2 Run as a service

Run the server under a process manager that restarts it on failure. Example systemd unit
(`/etc/systemd/system/surge-media.service`):

```ini
[Unit]
Description=SurgeMedia
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=surge-media
WorkingDirectory=/opt/surge-media
ExecStart=/opt/surge-media/node_modules/.bin/surge-media start
Restart=on-failure
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now surge-media
journalctl -u surge-media -f
```

`surge-media start` reads `.env` from its working directory, forwards SIGTERM and SIGINT to the server for a
clean shutdown, and exits with code 1 when its port is already taken. Variables set in the service environment
take precedence over `.env`.

For video and audio processing in `external` mode, add a second unit running `surge-media worker` (port 3001 by default,
`WORKER_PORT`), in the same directory.

### 5.3 Command-line interface

| Command | Purpose |
| --- | --- |
| `init` | Choose the database (`--provider sqlite\|postgresql\|mysql`, `--url`), the port (`--port`) and the public URL (`--site-url`); apply migrations; generate missing secrets; declare the use of the instance (`--usage evaluation\|community\|commercial`, § 7.10). `--yes` for non-interactive use (no usage question without `--usage`), `--skip-migrate` to only write `.env` |
| `start` | Start the web server (`--port`, else `PORT`, else 3000) |
| `worker` | Start a video and audio processing worker (`--port`, else `WORKER_PORT`, else 3001) |
| `db migrate` | Apply pending migrations (after each update) |
| `db reset` | Recreate the database schema, **deleting its data** (confirmation required; `--yes` to skip it) |
| `user mfa-reset <email>` | Reset an account's two-factor authentication (lost phone and recovery codes, including the last administrator); `--all` for every account when `NUXT_MFA_ENCRYPTION_KEY` is lost; `--yes` to skip the confirmation |
| `user password-link <email>` | Create a single-use link to choose an account's password: last administrator who forgot theirs, emergency account (§ 7.18). Valid 24 hours (7 days for an account that was never used). The current password works until the link is used; using it closes the sessions of the account. Recorded in the audit log, without the link |
| `sso disable` | Turn off single sign-on when the identity provider is down or badly configured: password sign-in comes back for everyone, without a restart (§ 7.18). Settings and linked accounts are kept; recorded in the audit log; `--yes` to skip the confirmation |
| `license clock-reset` | Bring the license reference-time mark back to this machine's clock, after the server clock ran ahead by mistake (§ 7.10); recorded in the audit log; `--yes` to skip the confirmation |
| `license usage [evaluation\|community\|commercial]` | Show the declared use of the instance, or declare it (§ 7.10); declaring the same value again confirms it; recorded in the audit log |
| `diagnose` | Print a support report without secrets (§ 17.1): version, configuration, database and migrations, storage, tools, license, running server, recent failures. `--out <file>` (mode 0600), `--json`, `--anonymize` (hides host names and the licensee), `--log <file>` (appends the redacted end of an exported log, `--lines`), `--url` or `--no-server` for the health probe. Read-only |
| `import plan --from <directory\|s3://bucket/prefix>` | Scan a directory or an S3 bucket of existing media and write a CSV manifest, one line per file (§ 9.1). No SurgeMedia server needed. `--out <manifest.csv>`, `--folders-from-path`, `--force`; for a bucket: `--s3-endpoint`, `--s3-region`, `--s3-path-style` |
| `import run <manifest.csv>` | Upload the files of a manifest to a project through the API (§ 9.1): resumable, without duplicates. API key in `SURGE_MEDIA_API_KEY` or `--key-file`. `--dry-run`, `--project`, `--root`, `--url`, `--create-folders`, `--create-tags`, `--concurrency`, `--visibility`, `--public-url`, `--no-dedupe`, `--retry-rejected`, `--reset-state`, `--json`; for `s3://` sources: `--s3-endpoint`, `--s3-region`, `--s3-path-style` |
| `import redirects <mapping.csv>` | Write the 301 redirects from the former addresses to the imported media (§ 9.1). `--format nginx\|caddy\|apache\|cloudflare\|json`, `--prefix`, `--origin`, `--out <file>`, `--force` |
| `demo snapshot --out <file.tar.gz>` | Capture the demo's reference content (database and media) into an archive, server running or not (§ 7.11); SQLite and local storage only. `--with-stats`: each restore writes a year of simulated statistics |
| `demo restore --from <file.tar.gz>` | Replace the database and media with those of a demo archive, server stopped (§ 7.11). Only with `NUXT_DEMO_MODE=true`, and never over a database that does not come from a demo snapshot |

With Docker, run a command in the web server's container:

```bash
docker compose exec surge-media node node_modules/@surge-media/core/dist/cli/index.mjs user password-link admin@example.com
```

In a script, add `--yes` to the commands that ask for a confirmation. If a confirmation gets no answer, the command changes
nothing and exits with code 1.

Every command accepts `--cwd <directory>` (installation directory, default: the current one) and `--lang en`
(or `SURGE_MEDIA_LANG=en`; French is the default). `npx surge-media --help` lists the options. The CLI refuses an
installation directory inside `node_modules`.

## 6. First sign-in

There is no public sign-up: accounts are created by administrators. The first one comes from two variables:

1. Set `NUXT_BOOTSTRAP_ADMIN_EMAIL` and `NUXT_BOOTSTRAP_ADMIN_PASSWORD` (12 characters minimum).
2. Start the server and sign in at `/login` with these credentials: the administrator account is created in the
   database, with a hashed password.
3. **Remove both variables and restart.** They only work while no user exists; afterwards they are ignored, but
   the server and the dashboard keep warning until they are removed.

Then invite your colleagues from **Users** (`/admin/users`). Invitation and password reset links can be copied,
or emailed when SMTP is configured (§ 7.8).

**Two-factor authentication (TOTP).** Each account can turn it on from **My account** (`/admin/account`) with any
authenticator app (Google or Microsoft Authenticator, 1Password, Bitwarden, Aegis…) and receives ten single-use
recovery codes. In **Settings › Security**, an administrator can make it required for administrators or for everyone:
the accounts concerned set it up during their next sign-in, before reaching the administration. A browser trusted at the
code step skips the code for `NUXT_PUBLIC_TRUSTED_DEVICE_DAYS` days. An administrator can reset another account's
two-factor authentication from its page; the server operator can do it with `surge-media user mfa-reset` (§ 5.3).
Account holders are notified by email of every change when SMTP is configured.

**Forgotten password.** An administrator creates a reset link from the account's page. When the last administrator has
forgotten theirs, the server operator creates one with `surge-media user password-link <email>` (§ 5.3).

**Single sign-on.** Your users can sign in with their company account (Microsoft Entra ID, Google Workspace, Okta,
Keycloak…): § 7.18.

## 7. Configuration reference

All settings are environment variables, read **once at startup**: restart after any change. With the npm
package they are usually in `.env` (template: [`apps/core/.env.example`](apps/core/.env.example), commented in
French); with Docker, in the container environment. Variables set in the process environment take precedence
over `.env`.

### 7.1 Installation and URLs

| Variable | Default | Role |
| --- | --- | --- |
| `PORT` | `3000` | Web server port (npm package; the container always uses 3000) |
| `WORKER_PORT` | `3001` | Port of a worker started with `surge-media worker` (health probe and metrics only) |
| `NUXT_SITE_URL` | — | **Public URL of the installation** (`https://media.example.com`). Required in production: absolute links, API and OpenAPI URLs are built from it. Without a reverse proxy, include the port |
| `NUXT_MEDIA_PUBLIC_URL` | `NUXT_SITE_URL` | Base URL of delivered media (`/m/…`) when it differs: CDN or dedicated media domain (§ 11.3) |
| `NUXT_TRUST_PROXY` | `true` | Trusted reverse proxies for `X-Forwarded-For`: `true` = loopback and private networks (including Docker networks), `false` = header ignored, or a list of addresses and CIDR ranges with `loopback` and `private` (`"private,203.0.113.10"`) |
| `SURGE_MEDIA_LANG` | system locale, else `fr` | Language of the CLI, of the container's startup messages and of the server logs (`en`, `fr`). The server ignores the system locale: `fr` unless this variable, or `start --lang`, says otherwise |

### 7.2 Database

| Variable | Default | Role |
| --- | --- | --- |
| `DATABASE_PROVIDER` | `sqlite` | `sqlite`, `postgresql` or `mysql` (MySQL and MariaDB). In the Docker image, inferred from `DATABASE_URL` when missing |
| `DATABASE_URL` | `file:./data/surge-media.db` | Connection URL; a relative SQLite path is resolved from the installation directory. Special characters of a password must be URL-encoded (`@` → `%40`). Encrypted connection: § 8.1 |

### 7.3 Sessions and secrets

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_APP_SECRET` | generated | Root secret of the application, 32 characters minimum: the session and two-factor cookie keys are derived from it. Changing it signs everyone out. Replaces `NUXT_SESSION_PASSWORD`, renamed with the same value by `surge-media db migrate` and by the Docker image |
| `NUXT_SESSION_MAX_AGE` | `43200` (12 h) | Session lifetime, in seconds |
| `NUXT_SESSION_COOKIE_SECURE` | `true` | Session cookie restricted to HTTPS (`localhost` excepted). Set `false` only for a test over plain HTTP |
| `NUXT_PUBLIC_TRUSTED_DEVICE_DAYS` | `15` | Days during which a browser marked "Trust this device" is not asked again for the password before sensitive actions (365 maximum, `0` disables the option) |
| `NUXT_MEDIA_SIGNING_SECRET` | generated | Secret of signed media URLs and delegated tokens. Changing it invalidates links already shared |
| `NUXT_MEDIA_PREVIOUS_SIGNING_SECRET` | — | Previous signing secret, still accepted during a rotation (keep it 7 days) |
| `NUXT_MFA_ENCRYPTION_KEY` | generated | Encrypts two-factor secrets, webhook signing secrets and the single sign-on client secret in the database (32 characters minimum). Back it up: if it is lost or changed, codes can no longer be checked and every account must set two-factor authentication up again (`surge-media user mfa-reset --all`). Missing: two-factor authentication cannot be turned on. Webhooks stop sending without it: restore the key, or change the secret of each webhook. Single sign-on stops too, and passwords are accepted again: restore the key, or enter the client secret again |
| `NUXT_BOOTSTRAP_ADMIN_EMAIL`, `NUXT_BOOTSTRAP_ADMIN_PASSWORD` | — | First administrator (§ 6); remove after the first sign-in |

"Generated" means: by `surge-media init` (npm) or on the container's first start (Docker), and never replaced
afterwards.

### 7.4 Media storage

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_MEDIA_STORAGE_DRIVER` | `local` | `local` (server disk) or `s3` |
| `NUXT_MEDIA_STORAGE_ROOT` | `./data/media` | Directory of the `local` driver (relative to the installation directory, or absolute) |
| `NUXT_MEDIA_STORAGE_PREFIX` | — | Prefix of every key, to share a bucket between installations (`prod/`). It is put in front of each key as is: end it with `/` (`surge-media diagnose` warns otherwise) |
| `NUXT_MEDIA_STORAGE_S3_BUCKET` | — | Bucket name |
| `NUXT_MEDIA_STORAGE_S3_REGION` | — | Region (`eu-west-3`; `auto` for Cloudflare R2) |
| `NUXT_MEDIA_STORAGE_S3_ENDPOINT` | — | Empty for AWS; endpoint of a compatible service (`https://<account>.r2.cloudflarestorage.com`) |
| `NUXT_MEDIA_STORAGE_S3_ACCESS_KEY_ID`, `NUXT_MEDIA_STORAGE_S3_SECRET_ACCESS_KEY` | — | Credentials |
| `NUXT_MEDIA_STORAGE_S3_FORCE_PATH_STYLE` | `false` | `true` for MinIO and other path-style services |

### 7.5 Uploads and images

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_MEDIA_MAX_UPLOAD_SIZE` | `26214400` (25 MiB) | Maximum size of an uploaded image, in bytes |
| `NUXT_MEDIA_MAX_VIDEO_UPLOAD_SIZE` | `536870912` (512 MiB) | Maximum size of an uploaded video, in bytes (`2147483647` at most) |
| `NUXT_MEDIA_MAX_AUDIO_UPLOAD_SIZE` | `536870912` (512 MiB) | Maximum size of an uploaded audio file, in bytes (`2147483647` at most) |
| `NUXT_MEDIA_UPLOAD_TIMEOUT` | `3600` | Seconds allowed to receive a whole upload. An upload with no data for 60 s is stopped in any case |
| `NUXT_MEDIA_VIDEO_PREPARE` | `faststart,metadata` | MP4/MOV preparation at upload, without re-encoding: `faststart` (index at the start, faster playback), `metadata` (location and device data removed), both, or `none` |
| `NUXT_MEDIA_AUDIO_PREPARE` | `metadata` | Audio preparation at upload, without re-encoding: `metadata` (descriptive metadata removed except title, artist, album, track and disc numbers, genre, comment, copyright and chapters; embedded cover art removed from the file and used as the poster image) or `none` (file kept as uploaded) |
| `NUXT_MEDIA_PROCESSING_CONCURRENCY` | `0` (= CPU cores) | Simultaneous image operations (upload analysis, previews) |
| `NUXT_MEDIA_PROCESSING_QUEUE` | `100` | Waiting image operations beyond that; a full queue answers 503 `SERVER_BUSY` with `Retry-After` |
| `NUXT_MEDIA_TRANSFORM_MAX_DIMENSION` | `4096` | Maximum width and height of a transformed image |
| `NUXT_MEDIA_TRANSFORM_FORMATS` | `jpg,png,webp,avif` | Enabled output formats |
| `NUXT_MEDIA_TRANSFORM_MAX_VARIANTS` | `50` | Derivatives per media version; beyond, new free parameters are refused (429 `TRANSFORM_QUOTA`) |
| `NUXT_MEDIA_TRANSFORM_RATE_LIMIT` | `60` | New unsigned free transformations per client IP and per minute; `0` = no limit (raise it behind a CDN) |
| `NUXT_MEDIA_TRANSFORM_PRESET_MAX_AGE` | `604800` (7 days) | Cache lifetime of URLs using a global or project preset |

### 7.6 Video and audio processing

The `NUXT_VIDEO_*` names date from before audio processing: `NUXT_VIDEO_PROCESSING`, `NUXT_VIDEO_CONCURRENCY` and
`NUXT_VIDEO_MEMORY_LIMIT` apply to both kinds.

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_VIDEO_PROCESSING` | `off` | `off`, `embedded` (the web server runs the jobs) or `external` (separate workers), see § 10 |
| `NUXT_SERVER_ROLE` | `web` | `worker` for a worker process (set by `surge-media worker` and the image's `worker` command) |
| `NUXT_FFMPEG_PATH`, `NUXT_FFPROBE_PATH` | `ffmpeg`, `ffprobe` | Binaries, from the `PATH` or as full paths |
| `NUXT_VIDEO_CONCURRENCY` | `1` | Simultaneous jobs per process (1 to 16) |
| `NUXT_VIDEO_THREADS` | `0` (= half the cores) | Threads per ffmpeg run (16 at most) |
| `NUXT_VIDEO_RENDITION` | `auto` | H.264 rendition: `auto` (only when useful: HEVC, 4K, HDR…), `always`, `never` (except converted formats) |
| `NUXT_VIDEO_PRESET`, `NUXT_VIDEO_CRF` | `veryfast`, `23` | x264 preset (`ultrafast` … `veryslow`) and quality (0 to 51, lower = better and heavier) |
| `NUXT_VIDEO_AV1` | `off` | Also produce an AV1/Opus rendition (`on`; needs `libsvtav1` and `libopus`) |
| `NUXT_AUDIO_RENDITION` | `auto` | AAC version of audio files (§ 10.2): `auto` (only when useful: Ogg, WebM, ALAC, or WAV and FLAC above 320 kbit/s), `always`, `never` (except converted formats) |
| `NUXT_VIDEO_MAX_DURATION` | `10800` (3 h) | Longest video re-encoded, in seconds. Audio files have a fixed limit of 24 hours |
| `NUXT_VIDEO_MEMORY_LIMIT` | `4096` | MiB of address space per ffmpeg run (Linux, `prlimit`); `0` = no limit |
| `NUXT_VIDEO_HLS` | `auto` | Adaptive streaming (HLS, § 10.1): `auto` (videos of at least `NUXT_VIDEO_HLS_MIN_DURATION` seconds that give at least two renditions), `always`, `off` |
| `NUXT_VIDEO_HLS_MIN_DURATION` | `30` | Shortest video streamed in `auto` mode, in seconds |
| `NUXT_VIDEO_HLS_LADDER` | `1080,720,480,360` | Streaming renditions (short side, in pixels), among these four values |

An invalid `NUXT_VIDEO_*` or `NUXT_AUDIO_*` value falls back to its default, with a warning at startup. Each process
applies its own variables: give workers the same values as the web server.

### 7.7 API rate limits

Requests per minute on `/api/v1`, counted in each process's memory:

| Variable | Default | Counted per |
| --- | --- | --- |
| `NUXT_API_RATE_LIMIT_PUBLISHABLE` | `300` | Publishable key and client IP |
| `NUXT_API_RATE_LIMIT_SECRET` | `1200` | Secret key |
| `NUXT_API_RATE_LIMIT_PERSONAL` | `1200` | Personal token |
| `NUXT_API_RATE_LIMIT_DELEGATED` | `300` | Delegated token issuer and client IP |
| `NUXT_API_RATE_LIMIT_UPLOADS` | `60` | Uploaded files per credential (on top of the limits above) |
| `NUXT_API_RATE_LIMIT_AUTH_FAILURES` | `30` | Refused credentials per client IP |

In every limit counted per client IP (API, sign-in, transformations), an IPv6 address counts for its whole
/64 network.

### 7.8 Email (SMTP)

Optional. With a host and a sender, invitation and password reset links can be emailed from the administration
("Send by email"); without them, links are copied and passed on by hand. Email also carries security notices,
disabled webhook notices and the monthly statistics report (§ 7.13).

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_SMTP_HOST` | — | SMTP server (required to send email) |
| `NUXT_SMTP_FROM` | — | Sender, such as `SurgeMedia <no-reply@example.com>` (required to send email) |
| `NUXT_SMTP_PORT` | `587` | 587 with STARTTLS, or 465 with `NUXT_SMTP_SECURE=true` |
| `NUXT_SMTP_SECURE` | `false` | TLS from the start of the connection (port 465) |
| `NUXT_SMTP_USER`, `NUXT_SMTP_PASSWORD` | — | Credentials, optional for relays without authentication |

Configure SPF, DKIM and DMARC for the sender's domain, or messages may land in spam.

### 7.9 Docker image only

| Variable | Default | Role |
| --- | --- | --- |
| `SURGE_MEDIA_MIGRATE` | `true` | `false`: the `server` command starts without migrating (extra instances; run `migrate` once instead) |
| `SURGE_MEDIA_SECRETS_DIR` | `/app/data/secrets` | Directory of the generated secrets |
| `<VARIABLE>_FILE` | — | Read a sensitive variable from a file (§ 4.5) |
| `SURGE_MEDIA_DEMO_SNAPSHOT` | — | Demo snapshot restored at every start of the `server` command (§ 7.11); requires `NUXT_DEMO_MODE=true` |

### 7.10 Commercial license

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_LICENSE_KEY` | — | Commercial license (content of the `.lic` file). Takes precedence over the license installed in **Settings › License**, which then becomes read-only; a change needs a restart. Optional: without a license (Community edition) or after it ends, only paid features switch off |

The license is verified on your server, offline, against public keys built into SurgeMedia: nothing is sent
anywhere. **Settings › License** shows its state (valid, expiring within 30 days, in its 30-day grace period after
expiry, expired, not valid), the licensee, plan, enabled features, covered production instances and dates, and
the **installation identifier** to quote to support and in your yearly statement of production instances.

The license is judged at a reference time that never goes back: the latest of the system clock, a mark kept in
the database and, with PostgreSQL or MySQL, the database server's clock. Turning the clock back therefore does not
extend a license; administrators are warned when the system clock is more than an hour behind. If the clock ran
ahead by mistake and pushed the mark forward, fix the clock, then run `surge-media license clock-reset` (§ 5.3).

**Declared use.** In **Settings › License**, with `surge-media init` or with `surge-media license usage`, the
operator states how the instance is used: **evaluation** (trial, development, staging: always free), **Community
production** (free: group revenue up to USD 500,000, no competing hosted service) or **production under a
commercial license** (§ 19). It is only a statement, kept in the database: SurgeMedia checks nothing and sends
nothing. The dashboard shows an information item (never a blocker) while the use is not declared, when the
statement is more than a year old, or when the declared use needs a commercial license and none is active.

**Registering the instance (optional).** **Settings › License** can prepare an email to Surge Up, the publisher,
with the instance identifier, the version and the declared use; you review it, complete it if you wish and send
it from your own mail app. Registered instances are told about security advisories and major releases.

### 7.11 Demo mode

A public instance that anyone can try, reset at fixed times. It is meant for a dedicated server or container:
never turn it on for an installation that holds real data.

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_DEMO_MODE` | `false` | `true` turns demo mode on |
| `NUXT_DEMO_RESET_INTERVAL` | `120` | Minutes between two resets (1 to 1440), aligned on midnight UTC; prefer a divisor of 1440 |
| `NUXT_DEMO_ACCOUNTS` | — | Accounts shown on the sign-in page, as JSON: `[{"email":"…","password":"…"}]` (4 at most); their role is read from the database |
| `NUXT_DEMO_UPLOAD_QUOTA` | `1073741824` | Bytes uploaded per reset cycle, in total; one IP address gets a quarter of it |
| `NUXT_DEMO_CONTACT_URL`, `NUXT_DEMO_ABUSE_URL`, `NUXT_DEMO_TERMS_URL` | — | Banner links: contact (`mailto:` or a booking page), content report, demo terms (`https:`, `http:` or `mailto:`). Without `NUXT_DEMO_TERMS_URL`, the terms link opens the built-in `/terms` page when the legal information below is set |
| `NUXT_DEMO_LEGAL_PUBLISHER_NAME` | — | Publisher of the demo, with its legal form (for instance `Jane Smith EI`), or just the name of a private individual. Turns on the `/legal`, `/privacy` and `/terms` pages |
| `NUXT_DEMO_LEGAL_TRADE_NAME`, `NUXT_DEMO_LEGAL_REGISTRATION` | — | Trade name; registration as it must appear (for instance `SIRET 123 456 789 00012`). Both optional: leave them empty for a publisher that is not registered (a private individual), and their lines are not shown |
| `NUXT_DEMO_LEGAL_ADDRESS`, `NUXT_DEMO_LEGAL_EMAIL`, `NUXT_DEMO_LEGAL_PHONE` | — | Published address (home or registered office), contact email and phone |
| `NUXT_DEMO_LEGAL_DIRECTOR` | the publisher | Publication director |
| `NUXT_DEMO_LEGAL_HOST_NAME`, `NUXT_DEMO_LEGAL_HOST_ADDRESS`, `NUXT_DEMO_LEGAL_HOST_PHONE` | — | Hosting provider of the server |
| `NUXT_DEMO_LEGAL_LOG_RETENTION_DAYS` | `30` | Server log retention stated by the privacy policy (1 to 3650 days): set your log rotation to match |

In demo mode:

- **Reference content is read-only.** Everything that existed when the snapshot was captured (accounts, projects,
  media, folders, presets, keys, origins, members) can be viewed but not changed or deleted: `403 DEMO_READ_ONLY`.
  Visitors can create anything and do anything with what they created; duplicating an example media item gives
  an editable copy. Global settings (two-factor policy, library transformation policy, license, reprocessing of
  every video) are read-only, and the shared demo accounts cannot turn on two-factor authentication.
- **Media uploaded by visitors** are served only to a signed-in session of the demo, never cached: a link shared
  or embedded elsewhere shows nothing (`404`). Reference media are served as usual. Keep `/m/` on the same site
  (no `NUXT_MEDIA_PUBLIC_URL` on another domain), or visitors cannot see their own uploads.
- **Uploads** keep the usual per-file limits (§ 7.5; set them low, for instance 5 MB for images and 50 MB for
  videos) and stop at `NUXT_DEMO_UPLOAD_QUOTA` until the next reset: `429 DEMO_QUOTA` with `Retry-After`.
- **Email is off** whatever the SMTP settings, so that the demo cannot relay spam.
- A **banner** on every page gives the next reset time and the configured links; every response carries
  `X-Robots-Tag: noindex, nofollow`. Each sign-in to a demo account writes one line to the server log (role only,
  no email or IP address), to count visits without tracking.
- **Legal pages** (`/legal`, `/privacy`, `/terms`, in English and French), filled from the `NUXT_DEMO_LEGAL_*`
  variables, are linked from the banner: legal notice (publisher, publication director, host, how to report content),
  privacy policy (server logs, cookies, content erased at each reset, rights) and demo terms (reset, shared space,
  forbidden content, reports and removal). They stay out of the repository and out of the snapshot. Missing
  required values are logged at startup and shown as "Not provided". These texts are a starting point, not legal
  advice: have them reviewed for your jurisdiction. Write a phone number with spaces or a `+` prefix
  (`+33 1 23 45 67 89`): a value made of digits only is read as a number and loses its leading zero.

**Reset.** At each reset time, the web server stops by itself (graceful shutdown). With `docker/compose.demo.yaml`,
Docker restarts the container (`restart: unless-stopped`) and the image restores `SURGE_MEDIA_DEMO_SNAPSHOT`
before migrating and starting: the demo is unavailable for 10 to 20 seconds. Without Docker, a supervisor does the
same, for instance systemd with `Restart=always` and `ExecStartPre=npx surge-media demo restore --from <file> --yes`.
To reset immediately (reported content), restart the container.

**Preparing the reference content.** `docker/compose.demo.yaml` has a `prepare` service: an ordinary instance on
its own volume and port 3001.

```bash
docker compose -f docker/compose.demo.yaml --profile prepare up -d prepare
# Sign in at http://localhost:3001 (bootstrap administrator), create the demo accounts, projects, media you own
# the rights to, processed videos, a royalty-free sound with its cover and transcript, keys… then capture:
docker compose -f docker/compose.demo.yaml exec prepare \
  node node_modules/@surge-media/core/dist/cli/index.mjs demo snapshot --out /snapshot/demo.tar.gz --with-stats --yes
docker compose -f docker/compose.demo.yaml up -d demo
```

The archive (`docker/snapshot/demo.tar.gz`) holds the database and the media folder, without sessions, trusted
devices, password links, audit log or secrets. With `--with-stats`, each restore also writes a year of **simulated
statistics** for the reference media, up to the time of the reset, in place of those in the snapshot: the Statistics
pages have something to show, and say that these figures are simulated. A snapshot taken with an older version is
migrated at each start; capture a new one after an update to save that time. Snapshots work with SQLite and local
storage only.

### 7.12 Webhooks

Projects can register up to 20 HTTPS endpoints that receive signed messages when their media change (project ›
**Webhooks** in the administration, for project owners and developers). Messages follow the
[Standard Webhooks](https://www.standardwebhooks.com/) format; applications check them with `verifyWebhook()` of
`@surge-media/client/server` (guide on the website). They are always off in demo mode.

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_WEBHOOKS_ENABLED` | `on` | `off`: no event is recorded and no outgoing call is made; the administration says so |
| `NUXT_WEBHOOKS_DISPATCH` | `on` | This process delivers messages. Every process (web server and workers) delivers by default and the queue in the database shares the work without sending twice; `off` on a process leaves delivery to the others |
| `NUXT_WEBHOOKS_ALLOWED_NETWORKS` | — | Internal networks allowed as destinations, `http://` included: same syntax as `NUXT_TRUST_PROXY` (`loopback`, `private`, addresses and CIDR ranges). Empty: only public addresses over `https://` |
| `NUXT_WEBHOOKS_RETENTION_DAYS` | `30` | Days of event and delivery history kept (purged every hour) |

- **Outgoing calls**: the server must reach the endpoints over HTTPS (port 443, or the port of the URL). Loopback,
  private, link-local (cloud metadata), shared and reserved addresses are refused unless listed in
  `NUXT_WEBHOOKS_ALLOWED_NETWORKS`, and each resolved address is checked again at connection time. Redirects are
  never followed. Open only the networks your own applications need: a project developer chooses the URL.
- **Signing secrets** are encrypted with `NUXT_MFA_ENCRYPTION_KEY` (§ 7.3): back it up with the other secrets.
- **Deliveries**: 15 s per call, 10 attempts over about 3 days. An endpoint is disabled automatically when it
  answers `410`, after 3 days of failures (10 in a row), or when more than 50,000 deliveries wait. The project
  owners and the creator of the endpoint receive an e-mail when SMTP is set up (§ 7.8), the dashboard shows it, and
  the audit log records it.

### 7.13 Delivery and API statistics

SurgeMedia counts what it serves on `/m/` and shows it in the administration: the **Statistics** page (every space
you can read), the **Statistics** tab of each project, a **Delivery** block on each media page (30 days, last served
to the hour), a **Delivery (30 d)** card on the dashboard, the **Never served** and **Not served for 90 days** filters
of the media lists, and a notice before a recently served media goes to the trash or is deleted. It also counts the
calls to its API, by credential (see **API calls** below).

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_ANALYTICS_ENABLED` | `on` | `off`: nothing is counted and the pages are hidden. Data already recorded stays until it is erased |
| `NUXT_ANALYTICS_RETENTION_DAYS` | `395` | Days of monthly totals kept, from 30 to 1100. Hourly totals are kept 48 hours and daily totals 90 days, then added to their month |
| `NUXT_ANALYTICS_TIMEZONE` | `UTC` | IANA time zone of days and months (`Europe/Paris`…). Hours are always UTC and shown in this zone |
| `NUXT_ANALYTICS_GEOIP_DB` | — | Path of a local GeoIP database in MMDB format: requests are then also counted by country (see **Setting up countries** below). Empty: countries are not counted |

- **Counted**: `GET` requests for originals, presets, free transformations, video renditions, posters and text tracks;
  one **streaming play** per HLS master playlist; `304` responses apart (already in the browser cache); bytes actually
  sent (a video read in several ranges counts as one request); **bandwidth saved** when an image derived file or a
  video rendition is sent in full, compared with the size of the original; refusals of existing media (`401`, `403`,
  `429`, `503`) by code; trashed media still requested; old versions redirected; derived files generated. Declared
  robots (search engines, social network previews, SEO tools) are counted apart.
- **Not counted**: `HEAD` requests, previews and pages of the administration (`NUXT_SITE_URL`), and everything a CDN
  or cache in front of SurgeMedia answers without passing it on.
- **API calls**: every request to `/api/v1` is counted by credential (calls of delegated tokens are added to the key
  or token that issued them), route (`GET /projects/{projectId}/media`, never the identifiers themselves), method,
  exact status and duration (100 ms or less, 500 ms or less, 2 s or less, longer). Calls refused before their route
  is known (missing or invalid credential, rate limit, unknown path) are grouped under `*`. `OPTIONS` preflights and
  the public documents (`/api/v1/openapi.json`, `/api/v1/errors`) are not counted. The **API keys** tab of each
  project and the **Personal tokens** page show the calls of the last 7 days; a click opens the usage of the credential
  (24 hours to 90 days: series, routes, statuses, durations), and revoking a credential still in use shows a warning.
  Project owners and developers see the keys of their projects; each user sees their own personal tokens.
- **From the API**: a secret key or a personal token with the `stats:read` scope can read a project's statistics:
  `GET /api/v1/projects/{projectId}/stats` (totals and series, `period` = `24h`, `7d`, `30d`, `90d` or `12m`),
  `…/stats/media` (most served media, paginated), `…/stats/breakdown/{dimension}` (formats, targets, presets,
  displaying sites, countries, refusals, robots, clients) and
  `GET /api/v1/projects/{projectId}/media/{mediaId}/stats` (30 days and last hour served). The scope is optional: a
  secret key only gets it when the person creating it holds it, a personal token only on the projects where its owner
  can read statistics, and publishable keys and delegated tokens never get it. The OpenAPI document
  (`/api/v1/openapi.json`) describes every field. When `NUXT_ANALYTICS_ENABLED=off`, these routes answer `404`.
- **Component signal (views and playbacks)**: requests do not tell whether a media item was seen, and a CDN hides
  most of them. When an application turns on the `analytics` option of `@surge-media/client` or `@surge-media/vue`
  (0.4.0 or later, off by default), the components measure in the browser a **view** (image, thumbnail or player at
  least half visible for 1 second, once per element and page) and, for videos and sounds, the first **playback**, the
  25%, 50% and 75% marks, the end, the **time played** and playback errors. They send them in batches every 10
  seconds, when the page goes to the background and when it closes (`sendBeacon`), to
  `POST /api/v1/projects/{projectId}/events`. The server only accepts a batch sent from an allowed origin of the
  project with its publishable key or a delegated token, 16 KiB and 100 events at most, 60 batches per minute per
  credential and address; it counts one view, playback or mark per address, media item and half hour, caps the time
  played by the duration of the media, and answers `204` even when it ignores part of the batch (`400` for an
  unreadable body, `413` above 16 KiB). An application that measures only part of its pages sends `sampleRate`
  (0.01 to 1): the server multiplies the counters accordingly. Views and playbacks then appear on the **Statistics**
  pages (cards, ranking of the most viewed or played media), on the **Delivery** block of each media page (progress of
  playbacks, time watched or listened, errors) and in the API (`sort=views` or `plays`). **Settings › Statistics ›
  Component signal** turns them off for the whole installation, and the **Component signal** switch of each project
  for that project: batches are then ignored, and the components see it in the project (`componentSignal: false`)
  and send nothing.
- **Countries** (optional): requests are also counted by country when you provide a GeoIP database: see **Setting up
  countries** below. The address of each counted request is looked up in memory, then forgotten: only the country code
  is added to the totals, `(unknown)` when the address is not in the database.
- **CSV export**: **Export as CSV** on the Statistics pages downloads what the page shows (space and period) for a
  spreadsheet: the series, the served media (5,000 at most) or the breakdowns. Columns have the same names as the API
  fields; the separator is a semicolon when the interface is in French, a comma in English. A title or file name that
  a spreadsheet would run as a formula is preceded by an apostrophe.
- **Monthly report**: with email configured (§ 7.8), each user can subscribe in **My account** to a report sent at
  the start of each month: requests and bytes for the past month, compared with the month before, and the most served
  spaces and media, limited to the spaces this user can read when it is sent. The first one covers the month of the
  subscription. The web server sends it during its hourly maintenance; if sending fails, it tries again every hour, 5
  attempts in all. `NUXT_SITE_URL` is needed for the links in the message.
- **Precision**: each process adds its counters in memory and writes them every minute in a few grouped statements,
  and when it stops. Figures are therefore up to one minute behind; a crash loses at most that minute. The ranking of
  the most served media is kept in memory in proportion to the time it takes, 5 minutes at most. Several processes or
  servers add up their own counters. The web server rolls up and purges old rows every hour.
- **Privacy**: these statistics never contain an IP address, a cookie, a visitor or device identifier, a User-Agent
  or the address of the page that displays the media. They are totals by space (hour, day, month) and by media (day,
  month), with the **domain** of the displaying site (from the `Referer` header, which browsers already reduce to the
  origin), the type of client (browser, robot, tool, application with an API credential), the format, preset and
  refusal code, and the country if you installed a GeoIP database. Counting displaying sites can be turned off in
  **Settings › Statistics**. Have your counsel confirm it, but these counters read and write nothing on the visitor's
  device and keep no personal data. The component signal sets no cookie and writes nothing to browser storage either;
  to discard duplicates, the server keeps in memory only a salted hash of the address, the media item and the event
  for 30 minutes, with a salt renewed every 24 hours, and never writes it. The components measure nothing when the
  browser sends Global Privacy Control (`respectPrivacySignals`, on by default).
- **Erasing**: **Settings › Statistics** erases everything, or everything before a date (your password is asked
  again). From the command line, on the server:

  ```bash
  npx surge-media stats purge --before 2026-01-01   # days, hours and months before that day
  npx surge-media stats purge --all                 # everything, including when each media was last served
  ```

  Both ask for confirmation (`--yes` for scripts) and are recorded in the audit log. A running server writes back
  at most one minute of counters. `surge-media diagnose` shows how many statistics rows are stored (§ 17.1).

Paragraph you can adapt for the privacy policy of the sites that display your media:

> **English** — Media on this site are served by SurgeMedia, a self-hosted media platform operated by
> [organization]. To measure how they are delivered, it keeps aggregated totals (number of requests, data sent, type
> of file, domain of the page that displays a media) by hour, day and month. [If countries are counted: The country
> is deduced from your IP address on our own server, and the address is not kept.] [If the site measures views: The page
> also reports when a media is displayed or played (views, playbacks, time played), to add them to these totals.] It
> sets no cookie, does not record your IP address or browser details, and keeps no data that could identify you.
> Monthly totals are kept for [13 months].
>
> **Français** — Les médias de ce site sont servis par SurgeMedia, une plateforme de médias auto-hébergée exploitée
> par [organisation]. Pour mesurer leur diffusion, elle conserve des totaux agrégés (nombre de requêtes, volume
> envoyé, type de fichier, domaine de la page qui affiche un média) par heure, par jour et par mois. [Si les pays
> sont comptés : Le pays est déduit de votre adresse IP sur notre propre serveur, sans conserver cette adresse.] [Si
> le site mesure les vues : La page signale aussi quand un média est affiché ou lu (vues, lectures, temps de lecture), pour
> l'ajouter à ces totaux.] Elle ne dépose aucun cookie, n'enregistre ni votre adresse IP ni les caractéristiques de
> votre navigateur, et ne garde aucune donnée permettant de vous identifier. Les totaux mensuels sont conservés
> [13 mois].

#### Setting up countries (GeoIP)

SurgeMedia ships no GeoIP database and calls no location service: each installation downloads its own file, under its
publisher's license. Nothing else has to be installed, SurgeMedia reads the file itself.

1. **Download a country database in MMDB format.** Two free ones (check their current conditions):

   | Database | Account | Updates | Conditions |
   | --- | --- | --- | --- |
   | [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite) | None | Monthly, manual download | Attribution (CC BY 4.0) |
   | [MaxMind GeoLite2 Country](https://dev.maxmind.com/geoip/geolite2-free-geolocation-data/) | Free account and license key | Automatic with [`geoipupdate`](https://dev.maxmind.com/geoip/updating-databases/) | Attribution; old versions deleted within 30 days of a new release |

   IPinfo databases work too, as do city databases (only the country is read from them).
2. **Place the file on the server**, readable by the user that runs SurgeMedia (`node` in the Docker image). Extract it
   first if it is compressed:

   ```bash
   sudo mkdir -p /var/lib/GeoIP
   gunzip dbip-country-lite-2026-12.mmdb.gz
   sudo mv dbip-country-lite-2026-12.mmdb /var/lib/GeoIP/country.mmdb
   sudo chmod 644 /var/lib/GeoIP/country.mmdb
   ```

3. **Give its path to SurgeMedia**, then restart it. With the npm package, in `.env`:

   ```bash
   NUXT_ANALYTICS_GEOIP_DB="/var/lib/GeoIP/country.mmdb"
   ```

   With Docker Compose, mount the folder read-only and give the path as the container sees it. Mount the folder rather
   than the file alone, or the container may keep reading the old file after an update:

   ```yaml
   services:
     surge-media:
       environment:
         NUXT_ANALYTICS_GEOIP_DB: /geoip/country.mmdb
       volumes:
         - data:/app/data
         - /var/lib/GeoIP:/geoip:ro
   ```

4. **Check it** in **Settings › Statistics**: **Visitor countries** shows the database in use and its date, or why
   countries are not counted (no database, file not found, unreadable file). The **Countries** breakdown appears on the
   Statistics pages with the first requests; earlier requests are not counted afterward. Requests from a local or
   private address are counted as unknown.

To update, replace the file: it is read again within a minute, without a restart, and the previous database stays in
use if the new file is unreadable. The country is that of the address SurgeMedia sees: behind a proxy or a CDN, check
`NUXT_TRUST_PROXY` first (§ 11.3).

### 7.14 Metrics (Prometheus)

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_METRICS_TOKEN` | empty | Token that `GET /metrics` requires (`Authorization: Bearer …`). Empty: the route does not exist (`404`). Use at least 32 random characters, for example `openssl rand -hex 32` |

Every process (web server, workers) serves its own metrics with the same token: see § 14.1.

### 7.15 Logs

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_LOG_FORMAT` | `text` | `text`: readable lines. `json`: one JSON object per line, for a log collector (§ 14.2) |
| `NUXT_LOG_LEVEL` | `info` | Lowest level written: `error`, `warn`, `info` or `debug` |
| `NUXT_LOG_REQUESTS` | `off` | Request log: `off`, `errors` (`5xx` and `429` responses) or `all` |

Set `SURGE_MEDIA_LANG=en` (§ 7.1) for messages in English.

### 7.16 Traces (OpenTelemetry)

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_TRACING_ENABLED` | `off` | `on`: record traces and send them (§ 14.3). An `OTEL_*` variable alone turns nothing on |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty | Address of the collector, such as `http://localhost:4318`. SurgeMedia adds `/v1/traces` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | empty | Full address for traces, used as is. Takes precedence over the previous one |
| `OTEL_EXPORTER_OTLP_HEADERS` | empty | **Secret.** Headers to send, such as the token of your service: `authorization=Bearer%20…`. Separate them with commas; write a space as `%20` |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | Share of requests kept, from 0 to 1, except media delivery |
| `NUXT_TRACING_DELIVERY_RATIO` | `0.01` | Share of `/m/` requests traced, from 0 to 1 |
| `NUXT_TRACING_SLOW_MS` | `1000` | Requests that take longer (ms) are always kept |
| `NUXT_TRACING_TRUST_PARENT` | `off` | `on`: continue the trace of the caller (`traceparent` header). Only behind a proxy or an application you trust |
| `OTEL_SERVICE_NAME` | `surge-media` | Service name shown in your tool |
| `OTEL_RESOURCE_ATTRIBUTES` | empty | Extra attributes, such as `deployment.environment.name=production` |

These standard variables are honoured too: `OTEL_EXPORTER_OTLP_TIMEOUT` (ms, 10,000 by default),
`OTEL_EXPORTER_OTLP_COMPRESSION` (`gzip` by default, or `none`), `OTEL_TRACES_SAMPLER` (`always_on`, `always_off`)
and `OTEL_SDK_DISABLED`. SurgeMedia only sends OTLP over HTTP in JSON: with another `OTEL_EXPORTER_OTLP_PROTOCOL`, it
logs a warning and sends JSON anyway.

### 7.17 Operations alerts

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_ALERTS_WEBHOOK_URL` | empty | Address that receives the alerts of this installation (§ 14.5), `https://` or `http://`, internal networks included |
| `NUXT_ALERTS_WEBHOOK_SECRET` | empty | **Secret** that signs these messages. Required: without it, nothing is sent to the webhook |

Generate the secret with:

```bash
node -e "console.log('whsec_' + require('node:crypto').randomBytes(32).toString('base64'))"
```

Alerts by email need no variable of their own: each administrator subscribes in **My account**, once SMTP is configured
(§ 7.8).

### 7.18 Single sign-on (SSO)

Your users sign in to the administration with their company account, through **OpenID Connect** and the authorization
code flow with PKCE. One identity provider per installation. SAML is not supported: Keycloak or Authentik can bridge a
SAML directory to OpenID Connect.

**License.** Single sign-on requires a license key that covers it (Business plan and above) for production use. To try
it in full, free and without a key, declare the use of the instance as **Evaluation** (§ 7.10). If the license ends,
passwords come back for everyone after the 30-day grace period: nobody is locked out.

Everything is set in **Settings › Single sign-on (SSO)**; one variable is optional:

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_SSO_CLIENT_SECRET` | — | **Secret** of the application registered with the provider, for those who want no secret in the database. Takes precedence over the one entered in the settings; a change needs a restart |

#### Before you start

- `NUXT_SITE_URL` is the public HTTPS address of the installation: the provider sends people back to
  `<NUXT_SITE_URL>/api/auth/sso/callback`. The settings page shows this address, ready to copy.
- The server reaches the provider over HTTPS. A provider on your internal network is allowed. If its certificate comes
  from an internal authority, give that authority to Node.js: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` (with Docker, mount
  the file in the container).
- `NUXT_MFA_ENCRYPTION_KEY` is set (§ 7.3): it encrypts the client secret. Not needed with `NUXT_SSO_CLIENT_SECRET`.
- The clocks of the server and of the provider are synchronized (NTP): 30 seconds of difference are tolerated.

#### Turning it on

1. Register SurgeMedia with your provider as a **web application with a client secret** ("confidential" client), using
   the redirect address above (values for each provider below).
2. In **Settings › Single sign-on (SSO)**, enter the display name, the provider address (issuer), the client ID and the
   client secret. Enter the end date of the secret too: the dashboard warns 30 days before. An expired secret stops every
   sign-in through the provider.
3. List the **allowed domains** (`example.com`). At the first sign-in, an existing account is linked by its email address
   when that address is in one of these domains and verified by the provider. Administrators are never linked this way:
   each one signs in with their password, then uses **My account › Single sign-on (SSO)**.
4. Save, then **Test sign-in**: the page shows what the provider sent and which account and role would result. The test
   creates nothing and opens no session.
5. **Enable sign-in**. The sign-in page now offers "Sign in with …"; passwords keep working.

Signing out of SurgeMedia does not close the session of the provider, so "Sign in with …" may reopen the same account
without asking anything: the sign-in page says so after signing out. "Use another … account", under the button, sends
`prompt=select_account` to Microsoft, Google and the providers that announce it, and `prompt=login` to the others. With
Keycloak, the page then asks for the password of the current account: **Restart login**, next to its name, lets you enter
another one.

Accounts are not created automatically unless you turn it on, for the allowed domains or for some groups. A new account
is an Editor and belongs to no project. A person who signs in through the provider is not asked for a SurgeMedia
two-factor code: the second factor is the provider's responsibility.

**Roles** are set in SurgeMedia by default. They can come from the provider instead: name the data ("claim") that holds
the groups, then map each group to a role. The role is read again at each sign-in; without a known group, sign-in is
refused. Project members are always managed in SurgeMedia.

#### Values for each provider

| Provider | Issuer | Sensitive actions | Groups |
| --- | --- | --- | --- |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant ID>/v2.0` | New sign-in required, with the optional claim `auth_time` | `roles` (application roles) |
| Google Workspace | `https://accounts.google.com` | Going through the provider is enough | None sent by Google |
| Okta | `https://<your-domain>.okta.com` | New sign-in required | `groups`, with the additional scope `groups` |
| Keycloak | `https://<host>/realms/<realm>` | New sign-in required | `groups` (mapper to add), or `realm_access.roles` |

The integration is tested with Keycloak 26. The steps for the other providers follow their documentation: the built-in
test tells you what is missing.

**Microsoft Entra ID** ([admin center](https://entra.microsoft.com))

1. **Entra ID › App registrations › New registration**. Supported account types: **Single tenant only**. The addresses
   shared by all organizations (`common`, `organizations`, `consumers`) are refused.
2. **Authentication › Add Redirect URI › Web**: the redirect address of SurgeMedia.
3. **Certificates & secrets › Client secrets › New client secret**: copy its **Value** at once, it is never displayed
   again. A client secret lasts 24 months at most.
4. **Token configuration › Add optional claim › ID**: `auth_time`. Without it, sensitive actions are refused to people who
   have no password.
5. Entra ID does not say whether an address is verified. In SurgeMedia, turn on **This provider's addresses can be
   trusted**, only if people cannot change their own address in your directory.
6. To give roles from Entra ID, prefer **App roles** (**Create app role**, then **Enterprise apps › Users and groups** to
   assign them) and enter `roles` in **Where to read the groups**: map the **Value** of each role. Groups work too
   (`groups` claim, by object ID), but Entra ID stops sending them beyond 200 groups per person: sign-in is then refused.

**Google Workspace** ([Google Cloud console](https://console.cloud.google.com/auth/clients))

1. Create a client of type **Web application**, with the redirect address of SurgeMedia as an authorized redirect URI.
   Restrict the audience of the application to your organization (**Internal**).
2. In SurgeMedia, the **allowed domains** are required: SurgeMedia checks the organization stated by Google (`hd`), so a
   personal Gmail account is refused.
3. Google cannot enforce a new sign-in: choose **Going through the provider is enough** for sensitive actions. A Google
   session left open on an unlocked computer is then enough to confirm them.

**Okta** (Admin Console)

1. **Applications › Create App Integration › OIDC - OpenID Connect › Web Application**, with the redirect address of
   SurgeMedia in **Sign-in redirect URIs**. Under **Assignments**, limit access to the groups concerned.
2. Copy the client ID and the client secret from the **General** tab.
3. For roles: **Sign On › OpenID Connect ID Token › Edit**, a **Group claims filter** named `groups` that keeps the useful
   groups only (100 at most). In SurgeMedia, add the scope `groups` in **Additional scopes**.
4. With a custom authorization server, the issuer is `https://<your-domain>.okta.com/oauth2/<server ID>`.

**Keycloak** (your realm)

1. **Clients › Create client**, type **OpenID Connect**. Turn on **Client authentication**, keep **Standard flow** only,
   and enter the redirect address of SurgeMedia in **Valid redirect URIs**.
2. Copy the client secret from the **Credentials** tab.
3. For roles, in the **Client scopes** tab of this client: **`<client>-dedicated` › Add mapper › By configuration › Group Membership**, with the token
   claim name `groups`, **Full group path** off and **Add to ID token** on.

#### Emergency accounts

By default, passwords keep working for every account. You can reserve them for **emergency accounts** (**Password
sign-in › Emergency accounts only**), so that everyone else always goes through the provider. SurgeMedia then requires at
least one emergency account ready to use: an active administrator, with a password and two-factor authentication
(**Emergency account** on the account's page). Keep its password and recovery codes in a safe place, away from the
provider. Each of its sign-ins is recorded in the audit log and reported to administrators by email (§ 7.8).

If the provider no longer answers, only emergency accounts can sign in; open sessions, media delivery and the API are not
affected. If no emergency account is usable either, two commands on the server give access back (§ 5.3):

```bash
npx surge-media sso disable                          # passwords work again for every account
npx surge-media user password-link admin@example.com # new password for this account, if needed
```

#### When someone leaves

Disabling a person at the provider stops their next sign-in, but SurgeMedia is not told about it:

1. Disable or delete the account at the provider.
2. In SurgeMedia, open the person's page (**Users**) and turn the account off: its sessions close at once and its personal
   access tokens stop working. Without this step, an open session lasts until its end (12 hours, `NUXT_SESSION_MAX_AGE`),
   and **personal access tokens keep working**.
3. Replace the secret API keys the person knew (project › **API keys**): they belong to the project, not to the person.

## 8. Database

| Provider | `DATABASE_URL` example | Use it for |
| --- | --- | --- |
| SQLite (default) | `file:./data/surge-media.db` | One server, moderate traffic, simplest backups |
| PostgreSQL | `postgresql://user:password@host:5432/surge_media` | Production, several processes or servers |
| MySQL / MariaDB | `mysql://user:password@host:3306/surge_media` | Same, when MySQL is your standard |

- Create an empty database and a dedicated user with rights to create tables; SurgeMedia creates its schema
  through migrations.
- **SQLite** switches the database to WAL mode at startup and warns if it cannot (network share, read-only file).
  Keep the file on a local disk, never on a network share. One process writes at a time: see § 13 before adding
  processes.
- **Migrations** run automatically when the Docker `server` command starts. With npm, run
  `npx surge-media db migrate` after each update. With SQLite, migrate while the server is stopped ("database
  is locked" otherwise).
- **Changing provider** (`init` or `db reset` with the new URL, then restart) creates an empty schema: data is
  not transferred, and there is no migration tool between providers yet. Choose PostgreSQL or MySQL from the
  start if you expect to grow.

### 8.1 Encrypted connection (TLS)

By default, SurgeMedia talks to PostgreSQL or MySQL without requiring encryption. This is fine when both run on the
same machine or the same private Docker network. Ask for TLS as soon as the connection crosses a network you do
not control, or when the database is a managed service:

| Database | Add to `DATABASE_URL` |
| --- | --- |
| PostgreSQL | `?sslmode=verify-full` |
| MySQL, MariaDB | `?ssl=true` |

The server, the workers, the commands and the migrations then encrypt the connection, and check the certificate of the
database and its host name. If the check fails, or if the database does not offer TLS, they refuse to connect: nothing is
sent in clear text.

**Up to 0.6.0, also add `&sslaccept=strict`** (`?sslmode=verify-full&sslaccept=strict`, `?ssl=true&sslaccept=strict`).
Without it, migrations do not follow the same rule: with MySQL and MariaDB they run in clear text, and with
PostgreSQL they accept any certificate. Later versions no longer need it; leaving it does no harm.

**Private certificate authority** (internal database, or a managed service that gives you a `ca.pem` file): give the
file to SurgeMedia, with an absolute path.

```yaml
    environment:
      DATABASE_URL: postgresql://user:password@db.example.internal:5432/surge_media?sslmode=verify-full
      NODE_EXTRA_CA_CERTS: /certs/ca.pem
    volumes:
      - ./ca.pem:/certs/ca.pem:ro
```

- With the npm package, set `NODE_EXTRA_CA_CERTS` in the environment of the service (systemd, PM2) and of the terminal
  where you run `surge-media`. Node.js reads it when it starts: in `.env`, it has no effect.
- Up to 0.6.0, set `SSL_CERT_FILE` to the same file as well, for the migrations.
- On Windows and macOS, migrations use the certificates of the system: add the authority there too.
- The host name in `DATABASE_URL` must be one of those in the certificate. An IP address only works if the certificate
  contains it.

**Certificate that cannot be checked** (for instance the one MySQL or MariaDB generates on its own): have the database use
a certificate signed by an authority you control. With MariaDB 11.4 or later, the SurgeMedia server accepts the generated
certificate, because it authenticates it with the password of the account, but migrations refuse it. To let them skip the
check, add `&sslaccept=accept_invalid_certs`: migrations stay encrypted, but would not detect a server that impersonates
the database.

To check the result, ask the database: `SELECT ssl, count(*) FROM pg_stat_ssl GROUP BY ssl;` on PostgreSQL, or make TLS
mandatory for the account (`hostssl` in `pg_hba.conf`; `ALTER USER … REQUIRE SSL;` on MySQL and MariaDB).

### 8.2 MySQL 8 without TLS, up to 0.6.0

Add `?allowPublicKeyRetrieval=true` to `DATABASE_URL`. Without it, SurgeMedia starts normally, but can no longer sign in to
MySQL after a restart of the database, and answers `503` until it is restarted itself. Later versions handle this on
their own. MariaDB and encrypted connections are not concerned.

## 9. Media storage

```dotenv
# Local disk (default)
NUXT_MEDIA_STORAGE_DRIVER="local"
NUXT_MEDIA_STORAGE_ROOT="/var/lib/surge-media/media"

# S3 or compatible (example: Cloudflare R2; MinIO: add NUXT_MEDIA_STORAGE_S3_FORCE_PATH_STYLE="true")
NUXT_MEDIA_STORAGE_DRIVER="s3"
NUXT_MEDIA_STORAGE_S3_BUCKET="surge-media"
NUXT_MEDIA_STORAGE_S3_REGION="auto"
NUXT_MEDIA_STORAGE_S3_ENDPOINT="https://<account>.r2.cloudflarestorage.com"
NUXT_MEDIA_STORAGE_S3_ACCESS_KEY_ID="…"
NUXT_MEDIA_STORAGE_S3_SECRET_ACCESS_KEY="…"
```

- Bucket objects stay **private**: every download goes through SurgeMedia, which applies visibility, signed URLs
  and transformations. Do not make the bucket public.
- The credentials need to read, write, list and delete objects in the bucket (or under the prefix).
- Switching storage changes neither the API nor the database: copy the existing files (same keys, same prefix)
  to the new location, then restart.
- With several processes or a worker on another machine, every process must see the same files: the same bucket
  and prefix, or the same disk mounted at the same path.
- `GET /api/health` checks that the storage answers.

### 9.1 Importing existing media

SurgeMedia only serves the media it has recorded. Files that already sit in a directory, behind URLs, or in the
bucket you now give to SurgeMedia are not picked up: they are imported once, with `surge-media import`. The
command is a client of the API: it needs the address of the server and a **secret key** of the target project (or
a personal token) with the `media:upload` scope, plus `media:write` to create folders and `tags:manage` to create
tags.

```bash
# 1. List the files of a directory in a manifest (one line per file, types detected from the contents).
npx surge-media import plan --from /var/www/uploads --folders-from-path --out uploads.csv

# 2. Check everything without uploading, then import. The key never goes on the command line.
export SURGE_MEDIA_API_KEY=sm_sk_…
npx surge-media import run uploads.csv --root /var/www/uploads --url https://media.example.com --create-folders --dry-run
npx surge-media import run uploads.csv --root /var/www/uploads --url https://media.example.com --create-folders
```

**Manifest.** A CSV file (UTF-8, comma-separated, quotes when a value holds a comma) with a header line. Only
`source` is required; write the manifest by hand, or export it from your own database, when the files are behind
URLs.

| Column | Content |
| --- | --- |
| `source` | Path relative to `--root` (default: the directory of the manifest), an `http(s)://` URL, or an `s3://bucket/key` address |
| `ref` | Reference of the file in its former system, 191 characters at most (default: `source`). It makes the import safe to run again |
| `title`, `alt` | Title and alternative text |
| `visibility` | `public` (default) or `private` |
| `folder` | Folder of the project, such as `brand/2024` (created with `--create-folders`) |
| `tags` | Tag slugs separated by `\|` (created with `--create-tags`) |
| `filename` | File name to record (default: the last segment of `source`) |

**What a run does.** For each line: read the file (a URL is downloaded to a temporary directory), recognize its
type, skip it when its reference is already on the server, attach it to an existing media item when the project
already holds the same contents (`--no-dedupe` to upload anyway), otherwise upload it. Two files are written next
to the manifest, with mode 0600:

- `<manifest>.mapping.csv`: for each line, `source`, `sourceRef`, `status` (`created`, `exists`, `deduplicated`,
  `rejected`, `failed`), `mediaId`, `version`, the delivery `url` and an error `code`. Load it in your database to
  rewrite your URLs; prefer storing `mediaId` and building URLs with `@surge-media/client`. The URL of a private
  media item is given without its temporary signature.
- `<manifest>.state.jsonl`: the progress, so that the same command resumes after an interruption. If it is lost,
  nothing is duplicated: the server refuses a reference it already holds.

Exit code `0`: every line is settled, permanent refusals included; `2`: some lines failed or remain, run the same
command again; `1`: the command could not run. Press Ctrl+C once to stop after the uploads in progress.

**From an S3 bucket.** When the files are in a bucket (AWS S3, Cloudflare R2, MinIO, Scaleway, OVHcloud…), the
command reads it directly. This is the bucket the files come **from**: its credentials are separate from those of
the SurgeMedia storage, are read from the environment only, and only need to list and read.

```bash
export SURGE_MEDIA_IMPORT_S3_ACCESS_KEY_ID=…
export SURGE_MEDIA_IMPORT_S3_SECRET_ACCESS_KEY=…
npx surge-media import plan --from s3://old-media/uploads/ --folders-from-path --s3-region eu-west-3 --out uploads.csv
npx surge-media import run uploads.csv --s3-region eu-west-3 --url https://media.example.com --create-folders
```

For an S3-compatible service, add `--s3-endpoint https://…` and, where the service needs it (MinIO, Garage),
`--s3-path-style`; the region defaults to `us-east-1` (`auto` for R2, the configured `s3_region` for Garage), and
the command says so when the service refuses the region. `SURGE_MEDIA_IMPORT_S3_SESSION_TOKEN` is read for temporary
credentials. The manifest then holds `s3://bucket/key` sources; `plan` reads the first kilobyte of each object to
recognize its type, `run` downloads each object to a temporary directory before uploading it.

**Redirecting the former addresses.** If the domain that served the files is yours, `import redirects` turns the
mapping table into 301 redirects to install on that server or CDN:

```bash
npx surge-media import redirects uploads.mapping.csv --format nginx --prefix /uploads --out surge-media-redirects.conf
```

| `--format` | Output | Where it goes |
| --- | --- | --- |
| `nginx` | A `map $uri $surge_media_redirect { … }` table | Include it in the `http` block, then add `if ($surge_media_redirect) { return 301 $surge_media_redirect; }` to the `server` block of the former site |
| `caddy` | A `map {path}` table followed by `redir` | Import it in the site block of the former address |
| `apache` | One `RedirectMatch 301` line per address (mod_alias) | Include it in the VirtualHost of the former site, or paste it in its `.htaccess` |
| `cloudflare` | The CSV of Bulk Redirects (`host/path,target,301`, no header) | Import it as a Bulk Redirect list |
| `json` | The raw list (`from`, `origin`, `to`, `status`) | Any other tool |

The former address of a file is the path of its URL when `source` is a URL; for a path or an `s3://` key it is
`--prefix` followed by the path (`blog/a.jpg` with `--prefix /uploads` gives `/uploads/blog/a.jpg`). `--origin
https://www.example.com` gives the former domain to these sources; the `cloudflare` format requires it. Rules match
the decoded path exactly and ignore the query string. An address holding a character that the configuration syntax
interprets (quote, backslash, `$`, brace, semicolon) is left out and listed, as is a path that would lead to two
different media items. The summary goes to the error output, so `… --format nginx > file.conf` stays clean. Always
check the result before loading it (`nginx -t`, `caddy validate`, `apachectl configtest`).

**Good to know.**

- Uploads are limited to 60 per minute per credential by default, and a file costs up to three requests
  (lookup by reference, lookup by contents, upload). For a large import, raise both `NUXT_API_RATE_LIMIT_UPLOADS`
  and `NUXT_API_RATE_LIMIT_SECRET` (`NUXT_API_RATE_LIMIT_PERSONAL` with a personal token) for the duration of the import
  (§ 7.7), then set them back. The command waits when the server asks it to, and names the limit that slowed it down.
  Order of magnitude measured on a laptop (SQLite, local storage): 5,000 images, 5.9 GB, about 84 min at the
  default limits, 12 min with the upload limit raised, 7 min with both.
- The files are **copied**: an import into the bucket SurgeMedia uses does not move the objects that were already
  there. Keep the former location readable until your application points to the new URLs, then remove it.
- When the server has neither `NUXT_SITE_URL` nor `NUXT_MEDIA_PUBLIC_URL`, pass `--public-url` so that the mapping
  table holds your public domain.
- SVG, HEIC and TIFF files are not accepted; formats that need converting (MKV, AVI, AIFF, WMA…) only while
  processing is active (§ 10). `import plan` lists what it leaves out in `<manifest>.rejected.csv`.
- With Docker, run it from the host with Node.js, or in the container when the files are mounted in it:
  `docker compose exec -e SURGE_MEDIA_API_KEY surge-media node node_modules/@surge-media/core/dist/cli/index.mjs import run /import/uploads.csv`.

## 10. Video and audio processing

Without processing (default `off`), MP4, WebM and QuickTime files are stored and delivered as uploaded;
MP4 and MOV files are only prepared for streaming (index at the start, location and device data removed),
without re-encoding.

Audio files (MP3, M4A, Ogg, WebM audio, WAV, FLAC) are recognised and analysed by the web server, whatever the mode:
their metadata is removed at upload (`NUXT_MEDIA_AUDIO_PREPARE`, § 7.5), their embedded cover becomes the poster
image, and the original is delivered without re-encoding. An MP4 or WebM file without a video track is stored as audio.

With processing enabled, SurgeMedia uses the system's ffmpeg, outside the request path, to remove GPS data
tracks, repair browser-recorded WebM files, extract a poster, produce an H.264 rendition when the original is
not widely playable (HEVC, 4K, HDR…), optionally an AV1 rendition, and accept more formats (MKV, AVI, 3GP,
MPEG-TS, OGV, WMV), converted on upload. Audio files that need it also get an AAC version that every browser plays, and
more audio formats are accepted (§ 10.2).

| Mode | Who runs the jobs | Use it when |
| --- | --- | --- |
| `off` (default) | Nobody | Images only, or videos and audio delivered as uploaded |
| `embedded` | The web server, with ffmpeg at the lowest priority | One machine, few videos; or audio only |
| `external` | One or more workers (`surge-media worker`, or the image's `worker` command) | Production with regular video uploads; workers can run on other machines |

**Install ffmpeg** (npm method): `apt install ffmpeg` on Debian 13 or Ubuntu 24.04, `winget install Gyan.FFmpeg` on
Windows. Version 6 or later with `libx264` and `aac` is required (Debian 12 and Ubuntu 22.04 ship older
versions). Check with `ffmpeg -version`, then in the administration: **Settings › Video and audio
processing** lists the version, the available encoders and any problem detected. If ffmpeg is missing or unusable, the
server starts normally and logs that video and audio processing is disabled.

**Workers** (`external` mode) need the same database and the same storage as the web server, hence PostgreSQL or MySQL
and shared storage when they run on another machine. Give them the same `NUXT_VIDEO_*` and `NUXT_AUDIO_*` variables,
run them under the same supervision as the web server, and do not expose their port: it only serves `/api/health`.
`GET /api/health` on the web server reports `videoProcessing.workers` (workers seen in the last 5 minutes) and
`videoProcessing.queued` (waiting jobs): alert when workers stay at 0 while the queue grows.

**Resources**, per simultaneous job: about 1.7 CPU-seconds per second of 1080p video (one minute of phone video
takes about 30 seconds on 4 cores; AV1 about 1.5 times more), 0.4 to 0.75 GiB of memory (more in 4K), temporary
space in `TMPDIR` for the outputs plus a copy of the original when the storage is S3, and one more file per
rendition in the storage.

**Adaptive streaming** (§ 10.1) roughly doubles the processing time and adds about 40% of the 1080p file to the
storage: see below to tune or disable it.

**Hardening**, recommended when third parties can upload videos or audio (API, delegated tokens): run workers as a
non-root user, with a read-only root file system except `TMPDIR` (on a disk volume large enough for the videos,
not an in-memory `tmpfs`) and, with local storage, the media directory; drop all capabilities
(`--cap-drop=ALL --security-opt no-new-privileges`); publish no port; limit their network to the database and
the storage; set container CPU and memory limits on top of `NUXT_VIDEO_CONCURRENCY`, `NUXT_VIDEO_THREADS` and
`NUXT_VIDEO_MEMORY_LIMIT`. Keep ffmpeg up to date: its version is shown in **Settings**.

### 10.1 Adaptive streaming (HLS)

When processing is on, each video of at least 30 seconds that gives at least two renditions also receives an
**HLS stream**: up to four renditions (1080p, 720p, 480p, 360p by short side, never upscaled) encoded in one
pass of ffmpeg, as CMAF (fMP4) files with byte-range segments of 4 seconds and a separate AAC sound. The player
picks the rendition from the viewer's bandwidth and switches during playback. The H.264 rendition, when one is
needed, is then copied from the 1080p rendition instead of being encoded a second time.

- **Settings**: `NUXT_VIDEO_HLS` (`auto`, `always`, `off`), `NUXT_VIDEO_HLS_MIN_DURATION`,
  `NUXT_VIDEO_HLS_LADDER` (for instance `720,480,360` to save the 1080p encode), § 7.6. **Settings › Video and
  audio processing** shows the values in force.
- **Cost**: about 3.7 CPU-seconds per second of 1080p video (one minute of video takes about 55 seconds on 4
  cores) and 1.4 GiB of memory per job; in storage, about 40% of the 1080p file on top of it. Measured on
  synthetic content: check on your own videos.
- **Existing videos**: **Settings › Video and audio processing › Process existing media** also queues the processed
  videos that do not have their stream yet; only the stream is produced, at low priority.
- **Delivery**: the master playlist is `/m/<id>/v<version>/hls/master.m3u8` (`streaming.hls.url` in the API),
  generated on each request; the files it lists are outside the version, under `/m/<id>/hls/<package>/`. For a
  private video, the playlist is signed like the original and puts an access token in the path of the files,
  valid for the whole playback (duration + 15 minutes, 24 hours at most). The token controls access, not copying.
- **Players**: Safari, iOS, Android and recent Chrome and Edge play it natively; elsewhere (Firefox), hls.js,
  which `@surge-media/vue` loads on demand. On a page of another domain, `<video>` needs
  `crossorigin="anonymous"`: Chrome does not play native HLS from another origin without it. The progressive
  files (`sources`) are still served.
- **Limits**: each rendition is one file of at most 2 GiB; beyond (a 1080p video longer than about an hour), the
  stream is not produced and the media page shows a note, while the H.264 rendition and the poster are still
  made. Videos longer than `NUXT_VIDEO_MAX_DURATION` get no stream.

### 10.2 Audio: AAC version and converted formats

Safari plays Ogg and WebM audio only from version 18.4, few browsers play ALAC, and WAV or FLAC files are heavy to
stream. When processing is on, SurgeMedia prepares an **AAC version** of these files after the upload: AAC-LC in an M4A
file, 128 kbit/s in stereo or 64 kbit/s in mono, without any tag. The original is not modified.

| File | `NUXT_AUDIO_RENDITION=auto` |
| --- | --- |
| MP3, M4A with AAC | No AAC version, and no job: the file already plays everywhere |
| Ogg, WebM, M4A with ALAC and other codecs not played everywhere | AAC version |
| WAV and FLAC | AAC version above 320 kbit/s, which is nearly always the case |
| AIFF, WMA, AMR, raw AAC (ADTS), CAF, Matroska audio, 3GP audio | Accepted only while processing is on, and always converted, whatever the variable |

- **Delivery**: the AAC version is `/m/<id>/v<version>/renditions/aac.m4a`, first in `sources` in the API, before the
  original when browsers can play it. To offer the original as "high quality", take the source whose `rendition` is
  `null`. The original of a converted format is served as a download only.
- **While it is being prepared**, an Ogg or WAV file already plays from its original; a converted format has an empty
  `sources` list and `processing.status` set to `pending`. `SmAudio` shows a message, then the player as soon as the
  version is ready.
- **Order and cost**: audio jobs go before waiting videos, and take about 1 second of one core per minute of sound; the
  AAC version adds about 1 MB per minute of stereo sound to the storage.
- **Limits**: 24 hours per file; copy-protected files (M4P, protected WMA) are refused at upload. The original of a
  converted format keeps its tags (title, artist, software…), the AAC version has none: remove the tags before
  uploading if the original must not reveal them.
- **Existing files**: **Settings › Video and audio processing › Process existing media** also queues the audio files
  that would benefit from an AAC version.

## 11. Reverse proxy, HTTPS and media domain

Serve SurgeMedia over **HTTPS** behind a reverse proxy, and never expose the application port to the Internet:
the examples publish it on `127.0.0.1` only. The proxy must forward the original `Host` header (used by the
cross-site request protection) and **append** the client address to `X-Forwarded-For`.

### 11.1 nginx

```nginx
server {
    listen 443 ssl;
    server_name media.example.com;

    ssl_certificate     /etc/letsencrypt/live/media.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/media.example.com/privkey.pem;

    client_max_body_size 520m;     # at least NUXT_MEDIA_MAX_VIDEO_UPLOAD_SIZE (nginx default: 1 MB)
    client_body_timeout 120s;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;   # stream uploads instead of buffering them on disk first
        proxy_read_timeout 3600s;      # long uploads
        proxy_send_timeout 3600s;
    }
}
```

Let 503 responses from the application through unchanged: no `proxy_intercept_errors` with an `error_page 503`,
no retry on another server for `http_503` (`proxy_next_upstream`). They carry a `Retry-After` header
(`SERVER_BUSY`, `PROCESSING_PENDING`).

### 11.2 Caddy and Traefik

Caddy obtains certificates, forwards `Host` and appends `X-Forwarded-For` on its own:

```caddyfile
media.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Traefik also appends `X-Forwarded-For` by default; raise its timeouts and body size limits for video uploads.

### 11.3 Client addresses, CDN and media domain

- The real client address is used by rate limits, the audit log, sessions and trusted devices. With the default
  `NUXT_TRUST_PROXY=true`, proxies on loopback and private networks are trusted. A proxy or CDN on a public
  address must be listed: `NUXT_TRUST_PROXY="private,203.0.113.0/24"`. Without any proxy, set `false`.
- A **CDN or cache in front of `/m/`** is recommended in production, especially for video: public media URLs are
  immutable (a replaced file gets a new version) and set no cookie. Making a public media item private, or deleting
  it, does not purge copies already cached by browsers or the CDN.
- **Streaming behind a CDN**: the files of a public stream are immutable (cached for a year), its master
  playlist for 60 seconds; a private stream is never stored by shared caches. Each rendition is a single file
  read by byte ranges: check your CDN's largest cacheable file (some plans stop around 512 MB, about 20 minutes
  of 1080p), otherwise those requests go to the origin.
- Behind a CDN, all requests come from a few addresses: list them in `NUXT_TRUST_PROXY`, and raise
  `NUXT_MEDIA_TRANSFORM_RATE_LIMIT` and `NUXT_API_RATE_LIMIT_PUBLISHABLE`, or the CDN's addresses hit the limits.
- A **dedicated media domain** (`NUXT_MEDIA_PUBLIC_URL=https://cdn.example.com`), pointing to the same application
  or to a CDN whose origin is the application, isolates media delivery from the administration session. It is
  the recommended setup in production.

## 12. Production checklist

- [ ] HTTPS reverse proxy in place; application port not reachable from the Internet.
- [ ] `NUXT_SITE_URL` set to the public URL; `NUXT_MEDIA_PUBLIC_URL` set if media use a CDN or their own domain.
- [ ] `NUXT_TRUST_PROXY` matches your proxies and CDN (§ 11.3).
- [ ] Bootstrap variables removed after the first sign-in (§ 6).
- [ ] Two-factor authentication required at least for administrators (**Settings › Security**, § 6).
- [ ] Single sign-on, if used: an emergency account ready and tested, end date of the client secret entered, and turning
      the SurgeMedia account off included in your leaver procedure (§ 7.18).
- [ ] `NUXT_APP_SECRET`, `NUXT_MEDIA_SIGNING_SECRET` and `NUXT_MFA_ENCRYPTION_KEY` stored safely, identical
      on every process, and included in backups.
- [ ] Upload size and timeouts aligned between SurgeMedia and the proxy (§ 11.1); enough space in `TMPDIR`.
- [ ] Database: PostgreSQL or MySQL if more than one process or sustained traffic (§ 13); encrypted connection if it
      leaves the machine or your private network (§ 8.1).
- [ ] Backups of the database, the media storage and the secrets, with a restore test (§ 15).
- [ ] `/api/health` monitored; logs collected; `/metrics` scraped with alerts, or an equivalent supervision (§ 14.1).
- [ ] Traces, if enabled: sent over HTTPS or an internal network, and their recipient covered by your privacy records
      (§ 14.3).
- [ ] Video and audio processing: ffmpeg up to date, workers supervised and hardened (§ 10).
- [ ] Webhooks: outgoing HTTPS allowed towards your applications; `NUXT_WEBHOOKS_ALLOWED_NETWORKS` limited to the
      internal networks that really receive webhooks, or empty (§ 7.12).
- [ ] Adaptive streaming: CPU and storage planned, or `NUXT_VIDEO_HLS` tuned; CDN able to cache large files (§ 10.1, § 11.3).
- [ ] Delivery statistics: `NUXT_ANALYTICS_TIMEZONE` set to your time zone, retention chosen, and the privacy
      policy of the sites that display your media updated (§ 7.13).
- [ ] A retention policy for the audit log: there is no automatic purge yet.
- [ ] Applications with several customers: one folder per customer, and delegated tokens issued with `folderId`. Without
      it, a `media:read` token reads every media item of the project, private ones included
      ([guide](https://mahmoud-nb.github.io/surge-media/guides/choosing-media/#one-folder-per-customer)).
- [ ] Users invited with the minimum role they need; API secret keys only on your servers.
- [ ] System clock synchronized (NTP): two-factor codes, signed links and the commercial license depend on it.
- [ ] Use of the instance declared, and a commercial license installed if a Business Source License exclusion
      applies to you (**Settings › License**, § 7.10 and § 19).
- [ ] `NUXT_DEMO_MODE` not set: demo mode is for a public demo instance only (§ 7.11).

Not available yet (factor this into your security assessment): SAML and automatic account provisioning (SCIM) for the
administration, and shared rate limits across instances (each process counts its own).

## 13. Scaling

**Measured** on a laptop (8 cores, 32 GB, SQLite, local storage, one Node.js process): with a mix of previews,
transformations, original files and API calls, about **1,650 requests per second and 1.5 Gbit/s per process**,
from 16 to 512 simultaneous connections, with no errors and stable memory (about 570 MB); only latency grows.
Measure on your own hardware before sizing.

**Adaptive streaming, measured** on the same laptop (on battery, load generator on the same machine), with a 1080p
video in four renditions and each viewer fetching a video and a sound segment every 4 seconds: with 300
simultaneous viewers of a private stream, on local storage or S3 (Garage), segments took 13 to 26 ms (median) and
less than 80 ms for 95% of them, with no errors, including while a 1080p ladder was encoding in `embedded` mode.
One process saturates between 500 and 1,000 viewers (about 350 to 550 segments per second, 90 to 230 MB/s): some
segments then take more than 4 seconds and players pause. Without pacing, one process serves about 1,200 segments
per second (290 MB/s). A public stream behind a CDN stays far from this limit, as its files are immutable; a
private stream is not stored by shared caches, so plan the instances for its simultaneous viewers. Chrome reads
each rendition with open-ended ranges that it interrupts when it switches; the server then stops reading (about
1 MB more than was sent, with S3).

- **SQLite** blocks the process during each query and while another process holds the write lock. Stay on SQLite
  with **one web server process** and moderate traffic (an `external` worker on the same machine is fine:
  it writes rarely). The dashboard warns administrators when the SQLite database is under pressure (waits,
  slow operations, time spent in the database): that is the signal to move to PostgreSQL or MySQL.
- **Beyond one process**: PostgreSQL or MySQL, shared storage (S3, or the same disk on every machine), then
  several web server instances behind a load balancer. Run migrations once (`migrate` command, or
  `SURGE_MEDIA_MIGRATE=false` on the extra instances) and give every instance the same secrets.
- Rate limits and in-memory caches are **per process**: with *n* instances, each limit is effectively
  multiplied by *n*.
- The largest gain usually comes from a **CDN in front of `/m/`** (§ 11.3): revalidated and cached media cost the
  server almost nothing.
- `NUXT_MEDIA_PROCESSING_CONCURRENCY` bounds image work per process: lower it on machines with little memory (a
  decoded 100-megapixel image takes several hundred MB).
- **Webhooks** are delivered by every process (16 calls at a time per process, 4 per endpoint) from a queue in the
  database. With SQLite and a large import, set `NUXT_WEBHOOKS_DISPATCH=off` on the web server to leave delivery
  to a worker (§ 7.12).

## 14. Health checks and monitoring

`GET /api/health` answers **200** when the database, the storage and the image engine respond, **503** otherwise:

```json
{
  "status": "ok",
  "checks": { "database": "ok", "storage": "ok", "imageProcessing": "ok" },
  "videoProcessing": { "mode": "external", "workers": 1, "queued": 0 }
}
```

- It reveals neither host nor version and can serve as the health probe for Docker (built in), Kubernetes or a load
  balancer. `videoProcessing` never changes the status (`null` values in `off` mode).
- It answers within 5 seconds: a database or storage that accepts the connection but stays silent counts as an error.
  Give your probe a timeout of at least 5 seconds.
- Logs go to the standard output and standard error: `docker logs`, `journalctl`, or your log collector, as text or
  JSON, in French or English (§ 14.2).
- The server checks itself every minute and warns administrators by email or webhook: disk almost full, storage
  unreachable, videos stuck, server errors… (§ 14.5). **A stopped server warns nobody**: keep an external probe on
  `/api/health`.
- **Settings › Monitoring** shows open and recently resolved alerts and who is notified, then, for the web server that
  answers, whether traces are sent and when, how many were dropped, the log settings and whether `/metrics` is open.
- The administration dashboard shows warnings to administrators: bootstrap variables still set, SQLite under pressure,
  missing two-factor encryption key, administrators without two-factor authentication, video and audio processing
  problems (**Settings › Video and audio processing**), open operations alerts (§ 14.5). Project owners and developers
  also see webhooks disabled by the server, trashed media still requested and, past 100 refusals over yesterday and
  today, expired signed links still requested.
- The **Statistics** page shows what the server delivers: requests, `304` responses, bytes sent, bandwidth saved,
  streaming plays, refusals by code, robots (§ 7.13). The **API keys** tab of each project and the **Personal tokens**
  page show the API calls of each credential, by route, status and duration (§ 7.13).
- Each webhook keeps its delivery history (30 days by default): status, attempts, HTTP code, duration, start of the
  response, body sent; failures can be sent again from there. `surge-media diagnose` counts endpoints, disabled
  endpoints and queued deliveries (§ 17.1).
- The audit log (`/admin/audit`) records changes to users, projects and members, API keys, tokens and origins,
  presets and settings, and sensitive media actions (visibility, move, deletion), with the real client address
  when `NUXT_TRUST_PROXY` is right. Sign-ins are not recorded there yet.

### 14.1 Prometheus metrics

With `NUXT_METRICS_TOKEN` set (§ 7.14), `GET /metrics` answers in the Prometheus text format, without any extra
dependency. A missing or wrong token gets `401`; the route is never cached and never counted in the statistics.
Prometheus adds the `instance` label: scrape **each process** (web servers and workers, `WORKER_PORT`) as its own
target, since every process counts its own requests. When the database is unreachable, the answer takes about 4 seconds
and leaves out what is read from it (processing jobs, stored bytes, license); `surgemedia_alert_active` is still there.

| Metric | Type | Content |
| --- | --- | --- |
| `surgemedia_build_info{version}` | gauge | Always 1, with the running version |
| `surgemedia_http_requests_total{area,status}` | counter | Requests by area (`delivery` for `/m/`, `api` for `/api/v1`, `admin` for the administration and its API, `other`) and status |
| `surgemedia_http_request_duration_seconds{area}` | histogram | Response time, except delivery (large files would only measure the network) |
| `surgemedia_delivery_bytes_total{target}` | counter | Bytes sent on `/m/` by target (`original`, `preset`, `transform`, `rendition`, `poster`, `track`, `stream`), administration previews included |
| `surgemedia_delivery_saved_bytes_total` | counter | Bandwidth saved by derived files compared with the original |
| `surgemedia_variant_generations_total` | counter | Derived files generated |
| `surgemedia_processing_queue{state}` | gauge | Image processing queue of the process (`active`, `pending`) |
| `surgemedia_video_jobs{state}` | gauge | Video and audio processing jobs in the database by state (read every 15 s) |
| `surgemedia_media_stored_bytes` | gauge | Bytes stored: originals, derived files and renditions (read every 5 min) |
| `surgemedia_database_pressure_level` | gauge | SQLite pressure: 0 none, 1 information, 2 warning |
| `surgemedia_license_days_remaining` | gauge | Days before the commercial license expires, when one is installed |
| `surgemedia_alert_active{code}` | gauge | Operations alerts open at the last check, by condition (§ 14.5); web servers only |
| `surgemedia_analytics_flush_seconds` | gauge | Duration of the last statistics write of the process |
| `nodejs_eventloop_delay_seconds{quantile}` | summary | Event loop delay since the previous scrape (0.5, 0.99, max): a blocked process, often a busy SQLite database, shows here first |
| `surgemedia_tracing_exported_total`, `surgemedia_tracing_dropped_total` | counter | Trace spans accepted by the collector, and dropped, when traces are on (§ 14.3) |
| `process_*`, `nodejs_heap_*` | gauge, counter | Memory, CPU time, open files, start time |

The repository provides examples in [`docker/monitoring/`](docker/monitoring/):

- `prometheus.yml`: a scrape job that reads the token from a file (`credentials_file`), never from the configuration
  itself. Put the token in that file with mode `0600`, readable by Prometheus only.
- `alerts.yml`: suggested rules: instance down for 5 minutes, more than 2 % of `5xx` responses, processing queue stuck
  for 30 minutes, event loop delay above 200 ms, SQLite under pressure, commercial license expiring within 30 days,
  and any other operations alert opened by the server (§ 14.5). Adjust the thresholds to your traffic.
- `grafana-dashboard.json`: a dashboard to import in Grafana (**Dashboards › New › Import**), with an `instance`
  variable: requests and errors by area, response time, bandwidth sent and saved, queues, event loop, memory, storage,
  SQLite pressure, license.

Keep `/metrics` off the public Internet when you can (internal network, or a proxy rule that only lets your Prometheus
server through): the token protects it, but the route has no rate limit of its own.

### 14.2 Logs

With `NUXT_LOG_FORMAT=json` (§ 7.15), every line is a JSON object, including those of the framework, the CLI
(`surge-media start`, `surge-media worker`) and the container's startup script:

```json
{"time":"2026-12-23T09:14:02.113Z","level":"warn","event":"video.job.failed","msg":"Processing job cm1… (media cm2…): TOO_LONG — … (final failure).","service":"surge-media","version":"0.5.0","role":"worker","instance":"web-1","jobId":"cm1…","mediaId":"cm2…","code":"TOO_LONG"}
```

| Field | Content |
| --- | --- |
| `time`, `level` | UTC time; `error`, `warn`, `info` or `debug`. `error` and `warn` go to standard error |
| `event` | **Stable code**, whatever the language. Filter and alert on it, never on the message |
| `msg` | Message in the language of `SURGE_MEDIA_LANG` |
| `service`, `version`, `role`, `instance` | `surge-media`, version, `web` or `worker`, host name |
| `trace_id`, `span_id` | Trace of the request or job, when traces are on (§ 14.3). A line can refer to a trace that was not kept; an error always leads to one |
| `error` | `name`, `code`, `message`, `stack` and `cause`, when an error is involved |
| Other fields | Identifiers and values of the event: `mediaId`, `jobId`, `userId`, `requestId`… |

Events are grouped by prefix:

| Prefix | Examples |
| --- | --- |
| `server.*`, `container.*` | `server.starting`, `server.listen.port_busy`, `container.migration` |
| `http.*`, `api.*` | `http.unhandled` (unexpected error), `http.request` (request log), `api.request.failed` (API error `500`, with the `requestId` returned to the caller) |
| `config.*` | Unknown or invalid variable, and the value used instead |
| `account.*`, `credential.*`, `delegated_token.*`, `audit.*`, `license.*` | `account.mfa.unreadable`, `audit.write.failed` |
| `mail.*` | `mail.password_link.failed`, `mail.stats_report.failed` |
| `database.*`, `cache.*`, `search.*`, `transform.*`, `stats.*` | `database.sqlite.pressure`, `stats.write.dropped` |
| `media.*`, `storage.*`, `upload.*`, `delivery.*` | `delivery.file.missing`, `storage.delete.failed` |
| `video.*` | `video.runner.disabled`, `video.job.retry`, `video.job.failed` |
| `webhook.*`, `demo.*` | `webhook.queue.failed`, `demo.reset.started` |
| `ops.*` | `ops.alert.opened`, `ops.alert.resolved` (§ 14.5), `ops.webhook.failed` |
| `tracing.*` | `tracing.started`, `tracing.endpoint.missing`, `tracing.spans.dropped` |
| `console`, `process.warning` | Lines written by the framework, a library or Node.js |

The full list is in the source code
([`messages/en.ts`](apps/core/server/lib/log/messages/en.ts)).

```bash
# Errors only
docker logs surge-media 2>&1 | jq -c 'select(.level == "error")'

# The log line behind an API error 500 (requestId of the response)
docker logs surge-media 2>&1 | jq -c 'select(.requestId == "2f1c…")'
```

In Grafana Loki: `{container="surge-media"} | json | event="http.unhandled"`. In a tool with its own field names, map
`time`, `level`, `msg` and `event` to them (`@timestamp`, `log.level`, `message` and `event.action` in Elastic Common
Schema).

**Request log.** `NUXT_LOG_REQUESTS=errors` or `all` writes one `http.request` line when a response ends: method,
route, status, duration (ms), bytes sent, area, project, media, credential. The route is the pattern
(`/api/v1/projects/:projectId/media`), never the requested address, which can hold the signature of a private link. The
health probe and `/metrics` appear only when they fail; interface files (`/_nuxt/…`) never do. Avoid `all` on a busy
delivery server: in our test it lowered the throughput of `304` responses by about 20 %. Your reverse proxy already
keeps an access log.

**Personal data.** Log lines hold neither e-mail addresses, client IP addresses, file names given by users nor secrets:
accounts and media appear by identifier. Free text from an error (mail server, database, storage) is cleaned of e-mail
addresses, tokens, signatures and the values sent to the database. It can still quote something unexpected: read a
log before sharing it, or use `surge-media diagnose --log` (§ 17.1), which also removes IP addresses and accepts
both formats.

### 14.3 Traces (OpenTelemetry)

A trace shows where the time of one request or one job went: each database query, storage access, image
transformation, wait in the processing queue, ffmpeg step or webhook delivery, with its duration. Traces are off by
default. Two variables turn them on:

```bash
NUXT_TRACING_ENABLED=on
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

SurgeMedia sends them in OTLP over HTTP, in JSON, to an OpenTelemetry Collector or to any tool that accepts this
format, such as Jaeger or Grafana Tempo. If your tool only takes gRPC or Protobuf, put a Collector in between. Set
the same variables on the web server and on the workers: `surgemedia.role` tells them apart.

**What is traced**

| Trace | Steps |
| --- | --- |
| Request, named after its route (`GET /api/v1/projects/:projectId/media`) | `prisma:client:operation`, `prisma:client:db_query`, `prisma:client:transaction`, `storage.*`, `processing.wait`, `image.transform`, `media.receive`, `media.analyse`, `media.prepare`, `smtp.send` |
| `video.job` | `video.probe`, `video.sanitize`, `video.repair`, `video.hls`, `video.h264`, `video.av1`, `video.poster`, `video.verify`, and `ffmpeg` under each of them |
| `webhook.deliver` | Database queries of the attempt |

Interface files (`/_nuxt/…`) are never traced. Reading a stored file is measured until its first bytes, not until the
end of its transfer to the visitor.

**What is kept.** SurgeMedia decides when the request ends. It keeps every `5xx` response, every request that logged
an error or took longer than `NUXT_TRACING_SLOW_MS`, every processing job and every webhook delivery; then a random
share of the rest. Media delivery works differently, to stay cheap on a busy server: the draw comes first, and a
request that is not drawn is not measured. If it ends with a `5xx`, its trace holds the request alone, without its
steps. `/api/health` and `/metrics` are kept only when they fail or are slow.

**From a log line to its trace.** With `NUXT_LOG_FORMAT=json`, the lines written during a traced request or job carry
`trace_id` and `span_id`, so Grafana can open the trace of a line in one click (§ 14.4). API errors also carry the
`requestId` returned to the caller (`surgemedia.request.id` in the trace).

**When the collector is down,** requests are not slowed. Spans wait in memory (4,096 at most) and are sent again
after a temporary failure, up to 5 times; then they are dropped and counted. A `tracing.spans.dropped` warning is
logged at most every 15 minutes. On shutdown, the last spans are sent within 5 seconds. Check the setup with
**Settings › Monitoring** or `surge-media diagnose`, which sends an empty request to the collector.

**Cost.** In our test with the default settings, `304` responses on `/m/` lost no measurable throughput and API lists
lost up to 2 %. Raising the shares costs more, on the server and in your tracing service.

**Personal data.** Traces leave your installation, so they hold neither client IP addresses, e-mail addresses, file
names, titles, requested addresses, storage keys, headers nor request bodies. SQL queries appear with placeholders
(`?`, `$1`), never with their values. Errors appear by code, without their message. Traces do hold internal
identifiers (project, media, API credential, webhook, processing job), the host name and the SQL text with table and
column names: if a third party hosts your tracing service, list it in your privacy records. SurgeMedia never sends
trace headers to your webhooks, your S3 storage or your mail server.

### 14.4 Example: logs and traces in Grafana

[`docker/compose.monitoring.yaml`](docker/compose.monitoring.yaml) adds an OpenTelemetry Collector, Tempo (traces),
Loki (logs) and Grafana to one of the two other Compose files, on the same server. In `docker/.env`:

```bash
GRAFANA_PASSWORD=<a strong password>
NUXT_LOG_FORMAT=json
NUXT_TRACING_ENABLED=on
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318
```

```bash
docker compose -f docker/compose.postgres.yaml -f docker/compose.monitoring.yaml up -d
```

Open `http://localhost:3001` (account `admin`), then **Explore**. The two data sources are linked: in the details of
a log line, **Trace** opens its trace; in a trace, **Related logs** opens its log lines. To list the log lines of
SurgeMedia, enter `{service_name="surge-media"}`.

- The Collector reads the log files Docker writes on a Linux server (`json-file` driver, the default). It runs as root,
  with read-only access to the logs of **every** container of the machine, and only keeps the lines of SurgeMedia.
  To avoid that access, remove the `file_log` receiver and send the logs with the tool you already use.
- Traces are kept for 14 days and logs for 30 days (`tempo.yaml`, `loki.yaml` in
  [`docker/monitoring/`](docker/monitoring/)).
- Nothing but Grafana is published, on `127.0.0.1` only. The containers talk to each other without authentication:
  keep this example to a single server.
- With an existing Grafana, copy `grafana-datasources.yaml` into its `provisioning/datasources/` directory and adapt
  the addresses.

### 14.5 Operations alerts

Every minute, each web server checks the conditions below and warns the people in charge when one appears, then when
it is over. Nothing to install or to turn on, except who receives the messages.

| Code | Opens when |
| --- | --- |
| `disk.low` | A volume the server writes to (local storage, SQLite database, temporary files) has less than 1 GB free, or less than 5 % of its size (20 GB at most) |
| `storage.unreachable` | The media storage has not answered for 3 checks in a row |
| `database.unreachable` | The database has not answered for 3 checks in a row |
| `database.pressure` | The SQLite database is under pressure (§ 13) |
| `video.stuck` | Video or audio processing jobs have been waiting for 30 minutes and none is running |
| `video.failures` | At least 5 video or audio processing jobs failed for good in the last hour |
| `webhooks.backlog` | More than 10,000 project webhook deliveries are waiting |
| `http.errors` | At least 2 % of the responses of a server are `5xx` over 10 minutes, and at least 20 of them |
| `license.expiring` | The commercial license expires within 30 days, or has expired |

The thresholds are fixed. For your own rules, use the metrics (§ 14.1). An alert closes after two healthy checks in a
row; a value close to its threshold neither opens nor closes it.

**Who receives them**

- **By email**: administrators subscribe in **My account › Operations alerts**, in the language of the interface at that
  moment. SMTP must be configured (§ 7.8). Alerts found by the same check are grouped in one message.
- **By webhook**: set `NUXT_ALERTS_WEBHOOK_URL` and `NUXT_ALERTS_WEBHOOK_SECRET` (§ 7.17). One message per alert.
- **On screen**: the dashboard and **Settings › Monitoring**, where **Send a test message** tries both channels.
- **In the logs**: `ops.alert.opened` and `ops.alert.resolved`, with the condition in `alert`. To alert from your log
  tool: `| json | event="ops.alert.opened"` in Loki, `@event:ops.alert.opened` in Datadog, `event : "ops.alert.opened"`
  in Kibana.

You get one message when an alert opens, a reminder every day while it lasts (every week for the license) and one when
it is resolved. A failed delivery is tried again at the next checks, 5 times in all. With several web servers on the same
database, only one of them sends each message.

**API keys and personal tokens** follow another path. When a secret key or a personal token is about to expire, the
owners of the project or the holder of the token get an email 7 days before, then the day before. No subscription is
needed, only SMTP. Credentials created for 7 days or less are left out.

**Webhook format.** Messages are signed like project webhooks (§ 7.12), following
[Standard Webhooks](https://www.standardwebhooks.com/): the same code checks both, for example `verifyWebhook()` from
`@surge-media/client/server`.

```json
{
  "type": "ops.alert.opened",
  "timestamp": "2026-12-23T08:00:00.000Z",
  "data": {
    "alert": {
      "id": "cmx…",
      "code": "disk.low",
      "openedAt": "2026-12-23T08:00:00.000Z",
      "resolvedAt": null,
      "details": { "roles": ["storage", "database"], "free": 2147483648, "total": 107374182400 }
    },
    "reminder": false,
    "site": "https://media.example.com",
    "message": { "en": "Low disk space. 2 GB free out of 100 GB (media storage and SQLite database).", "fr": "…" }
  }
}
```

| `type` | Sent |
| --- | --- |
| `ops.alert.opened` | When an alert opens, then at each reminder (`reminder` is `true`) |
| `ops.alert.resolved` | When it is over |
| `ops.alert.test` | From **Send a test message**; `data` holds `site` and `message` only |

`webhook-id` is the same for every attempt of a message: use it to ignore duplicates. Slack, Discord and similar tools
expect their own format: put a relay in between (n8n, Make, or a few lines of code) that passes `message` on.

**Limits**

- The checks run inside the server. When it is stopped, frozen or cut off from the network, no message leaves: an
  external probe on `/api/health` is still needed, from another machine.
- When the database is unreachable, the server warns the last subscribers it knows of. Each web server cut off from the
  database sends its own message, since they can no longer agree on who sends it. A server that starts without a database
  knows no subscriber: only the webhook works then.
- Messages never hold paths, addresses, file names or secrets.

## 15. Backup and restore

Back up together:

| What | Where |
| --- | --- |
| Database | SQLite file with its `-wal` and `-shm` files, or your PostgreSQL / MySQL database |
| Media | `NUXT_MEDIA_STORAGE_ROOT` (local storage), or the bucket (versioning or replication on your side) |
| Secrets | `NUXT_APP_SECRET`, `NUXT_MEDIA_SIGNING_SECRET` and `NUXT_MFA_ENCRYPTION_KEY`: `.env`, your secret store, or `/app/data/secrets` in Docker |
| Configuration | `.env`, Compose files, proxy configuration |

```bash
# SQLite, server running (sqlite3 command-line tool)
sqlite3 data/surge-media.db ".backup 'surge-media-backup.db'"

# PostgreSQL
pg_dump -Fc -d surge_media -f surge-media.dump

# MySQL / MariaDB
mysqldump --single-transaction surge_media > surge-media.sql

# Docker volume (SQLite + local media + secrets), container stopped
docker stop surge-media
docker run --rm -v surge-media-data:/data -v "$PWD":/backup debian:13-slim \
  tar czf /backup/surge-media-data.tgz -C /data .
docker start surge-media
```

Back up the database first, then the media: files added in between are merely left unreferenced. For a strictly
consistent copy, stop the server or snapshot the volume. To restore, install the **same SurgeMedia version** as
the backup, restore the database, the media and the secrets, then start it. Test a restore regularly.

## 16. Updating

Read the [changelog](apps/core/CHANGELOG.md) and the release notes first (breaking changes are possible before
1.0), and back up (§ 15).

```bash
# npm package
npm install @surge-media/core@<version>
npx surge-media db migrate          # SQLite: with the server stopped
sudo systemctl restart surge-media  # and the workers

# Docker Compose (pin the new version in SURGE_MEDIA_IMAGE or the Compose file)
docker compose -f docker/compose.postgres.yaml pull
docker compose -f docker/compose.postgres.yaml up -d   # the server applies migrations at startup
```

Update the web server and the workers to the same version. Downgrading is not supported once new migrations
have run: restore the backup instead.

If migrations are still pending, `surge-media start` and `surge-media worker` start anyway, with a warning that gives
their number and the command to run.

Some updates finish in the background after the restart. Since 0.3.0, the web server computes the loading
placeholder (ThumbHash and average color) of existing images, and of videos and audio files with a poster, one
media item at a time and only while no image work is waiting. The startup log gives the number of media items
to process, and `surge-media diagnose` shows how many remain. Until then, the API returns `placeholder: null`
for them.

## 17. Troubleshooting

### 17.1 Diagnostic report

Before asking for help, run:

```bash
npx surge-media diagnose --out surge-media-report.md
```

With Docker: `docker compose exec surge-media node node_modules/@surge-media/core/dist/cli/index.mjs diagnose`
(the report goes to the standard output; redirect it to a file).

The report starts with a list of **findings** (errors, warnings, information: missing or too short secrets, pending
migrations, unreachable database, unknown variables that are probably typos, missing ffmpeg, low disk space, license
or declared use, a server probe in error, open alerts…), then describes the system, the configuration, the database, the
storage, media processing, email, alerts, the license, the running server (its `/api/health` probe, queried locally)
and the latest failed processing jobs.

It is built to be sent as is: **no secret** (only their length), **no personal data** (no email address, account,
project or media name, IP address: only counts) and no content. Host names (public URL, database, S3, SMTP) are shown
because support needs them; `--anonymize` hides them, as well as the licensee. `--log <file>` appends the last lines
of a log you exported (`pm2 logs --nostream --lines 500 > app.log`, `docker compose logs surge-media > app.log`), after
replacing the values of your secrets, email and IP addresses, keys, tokens and credentials found in URLs. The command
writes nothing (except `--out`) and sends nothing: review the report, then attach it to your request.

### 17.2 Common problems

| Symptom | Cause and solution |
| --- | --- |
| Sign-in accepted, then back to `/login` | Session cookie refused over plain HTTP: serve over HTTPS (or `localhost`); `NUXT_SESSION_COOKIE_SECURE=false` for a test only |
| First sign-in refused | A user already exists, the bootstrap variables are missing, or the password has fewer than 12 characters (the server logs the reason at startup) |
| Two-factor code always refused | The phone's clock is off (codes change every 30 s): turn on automatic time; a code cannot be used twice |
| "Two-factor authentication is unavailable on this server" | `NUXT_MFA_ENCRYPTION_KEY` missing or changed: restore the backed-up key; if it is lost, `surge-media user mfa-reset --all` and every account sets it up again |
| Last administrator's password forgotten | `surge-media user password-link <email>` on the server (§ 5.3), then open the link |
| Single sign-on: "The provider refused the request" or a redirect error at the provider | The redirect address registered at the provider must be exactly `<NUXT_SITE_URL>/api/auth/sso/callback` (scheme, host, port, no trailing slash) |
| Single sign-on: "The provider did not respond" | Outgoing HTTPS blocked, wrong issuer, or internal certificate authority: set `NODE_EXTRA_CA_CERTS` (§ 7.18) |
| Single sign-on: every sign-in refused overnight | Client secret expired at the provider: enter the new one, with its end date. Meanwhile, an emergency account, or `surge-media sso disable` |
| Single sign-on: a sign-in is refused, without a clear reason for the person | The server log gives the reason (`account.sso.refused`); **Test sign-in** in the settings shows what the provider sends |
| Single sign-on: sensitive actions always refused | The provider does not send `auth_time`: add it (Entra ID), or choose **Going through the provider is enough** (Google) |
| Phone and recovery codes lost | An administrator resets it from the account's page; for the last administrator, `surge-media user mfa-reset <email>` on the server |
| License refused: "not signed with a key this version recognizes" | The license needs a newer SurgeMedia version: update, or write to the licensing contact |
| "Server clock behind" (Settings › License, dashboard) | Fix the system time (NTP). If it was the clock that had run ahead by mistake, run `surge-media license clock-reset` once it is right (§ 7.10) |
| Demo container stops at start: database "doesn't come from a demo snapshot" | The data volume holds a database that was not restored from a snapshot (for instance the `prepare` volume): give the `demo` service its own, empty volume (§ 7.11) |
| Demo: visitors' uploads don't show in the administration | Media are served on another domain (`NUXT_MEDIA_PUBLIC_URL`), where the session cookie is not sent: serve `/m/` on the demo's own site (§ 7.11) |
| `403 Cross-origin request blocked` | The proxy rewrites the `Host` header, or a modifying request comes from another origin |
| `appSecret` is not set (500 on sign-in) | Run `surge-media init` (or `db migrate` to rename an old `NUXT_SESSION_PASSWORD`), or set `NUXT_APP_SECRET` to 32 characters or more (`openssl rand -base64 32`) |
| `start` stops at once with exit code 1 | Port already used: another `--port`/`PORT`, or stop the other application; update `NUXT_SITE_URL` if it contains the port |
| `start` refuses to run with SQLite (npm 12) | Install scripts not approved: `npm install-scripts approve better-sqlite3 @prisma/engines prisma`, then `npm rebuild better-sqlite3 @prisma/engines` |
| "database is locked" during a migration | SQLite held by the running server: stop it while migrating (the Docker `server` command migrates on its own) |
| Docker: "cannot write /app/data/secrets" | Host directory not owned by uid 1000: `chown -R 1000:1000 <directory>`, or provide both secrets |
| Docker: container stops after "database unreachable (20/20)" | `DATABASE_URL` wrong (service name, port, password not URL-encoded) or network not shared |
| Migration refused: `P1011`, "Error opening a TLS connection" or "Client asked for SSL" | The certificate of the database is not recognized, its host name is not the one in `DATABASE_URL`, or the database does not offer TLS (§ 8.1) |
| After updating from 0.6.0, migrations refused with MariaDB 11.4 or later and `?ssl=true` | They used to run in clear text and now check the certificate: give the authority, or see "Certificate that cannot be checked" (§ 8.1) |
| `503` after a restart of MySQL 8, "RSA public key is not available client side" in the log | Up to 0.6.0, without TLS: § 8.2 |
| Links to media built with `http://localhost` | `NUXT_SITE_URL` (or `NUXT_MEDIA_PUBLIC_URL`) missing or wrong |
| Audit log or rate limits see the proxy address (`172.x`, `10.x`) | Proxy on a public address not listed in `NUXT_TRUST_PROXY`, or proxy not appending `X-Forwarded-For` |
| 413 on uploads | Proxy body limit below the upload limit (`client_max_body_size`) |
| 408 `UPLOAD_TIMEOUT` | No data for 60 s: connection lost, or proxy buffering the whole body (`proxy_request_buffering off`) |
| Webhook URL refused: "on an internal network the operator hasn’t opened" | The endpoint resolves to a loopback or private address: add its network to `NUXT_WEBHOOKS_ALLOWED_NETWORKS` (§ 7.12) if it is one of your applications |
| "Webhook disabled by the server" | The endpoint answered `410`, failed for 3 days, or had more than 50,000 deliveries waiting: fix it, **Turn back on**, then **Resend the failures of the last 7 days** on its page |
| Webhook page: "Secret cannot be read" | `NUXT_MFA_ENCRYPTION_KEY` missing or changed since the secret was created: restore the key, or **Change the secret** and update your application |
| Your application rejects every webhook signature | It checks a body parsed then serialized again (pass the raw body), uses an old secret, or its clock is more than 5 minutes off |
| Video upload cut after exactly 5 minutes | `NUXT_MEDIA_UPLOAD_TIMEOUT` or the proxy timeouts too low |
| 503 `SERVER_BUSY` | Image queue full: retry after `Retry-After`; adjust `NUXT_MEDIA_PROCESSING_*` |
| 429 `TRANSFORM_QUOTA` on `/m/` | 50 derivatives for this media version (reuse sizes or presets), or too many new transformations from one address (CDN: raise `NUXT_MEDIA_TRANSFORM_RATE_LIMIT`, list it in `NUXT_TRUST_PROXY`) |
| A media item answers 404 or its download is cut, although it is listed in the administration | Its file is missing from the storage or incomplete (partial restore, other disk or bucket): the server log gives its storage key, once per hour and file. Restore it from the backup, or replace the file in the administration |
| Private image broken on an external page after a secret change | Old links were signed with the previous secret: set it in `NUXT_MEDIA_PREVIOUS_SIGNING_SECRET` for 7 days |
| Upload refused with 415 | Format not accepted (HEIC, TIFF, SVG…, copy-protected audio), or a format that needs converting (MKV, AVI, AIFF, WMA…) while processing is inactive (§ 10) |
| "Video and audio processing disabled: …" at startup | Install ffmpeg 6+ with `libx264` and `aac`, or set `NUXT_FFMPEG_PATH`/`NUXT_FFPROBE_PATH`, then restart |
| Settings: "no worker able to process has reported in the last 5 minutes" | No worker running, a worker on another database, or a worker stopped (see its log); allow 30 s after a worker starts |
| Worker log: "media files not found in the configured storage" | Storage not shared with the web server: same bucket and prefix, or same disk at the same path |
| A video has no adaptive streaming (`streaming` is `null`) | Shorter than `NUXT_VIDEO_HLS_MIN_DURATION`, under about 420 pixels on its short side (one rendition only), `NUXT_VIDEO_HLS=off`, or uploaded before: **Process existing media** (§ 10.1) |
| An audio file does not play in Safari or on an older phone | Ogg, WebM or ALAC file without its AAC version: turn processing on, then **Process existing media** (§ 10.2) |
| Media page note "Adaptive streaming could not be produced" | A rendition over 2 GiB (long 1080p video) or an output rejected by the checks: the video still plays without it; lower `NUXT_VIDEO_HLS_LADDER` or run processing again |
| HLS video does not play in Chrome on another site | Add `crossorigin="anonymous"` to `<video>` (delivery allows any origin) |
| Video returns 503 `PROCESSING_PENDING` for a few seconds | Normal while a GPS data track is removed; if it lasts, no worker processes the queue |
| "Cannot allocate memory" in a processing job | `NUXT_VIDEO_MEMORY_LIMIT` reached (4K, 8K, HDR): raise it or lower `NUXT_VIDEO_THREADS` |
| "No space left on device" in a job | `TMPDIR` full: plan space per simultaneous job (§ 10) |
| Dashboard: "The SQLite database is under pressure" | Move to PostgreSQL or MySQL if the traffic lasts; never let several processes write to the same SQLite file (§ 13) |
| No "Send by email" button | `NUXT_SMTP_HOST` or `NUXT_SMTP_FROM` missing; restart after setting them |
| "The email could not be sent" (502 `MAIL_FAILED`) | SMTP unreachable, credentials refused, wrong port or TLS: details in the server log |
| API: 403 `SECRET_IN_BROWSER` | Secret key or personal token used from a browser: call through your server, or use a publishable key |
| API: 403 `ORIGIN_NOT_ALLOWED` | Add the site's exact origin (scheme, host, port) to the project's allowed origins |
| Media picker of your application: no **Upload** tab, or no folders | The delegated token lacks the `media:upload` scope; a publishable key never gives folders or uploads |
| API: 429 for every request from one machine | More than 30 refused credentials in a minute from that address: fix the credential and wait |

Other questions: the [FAQ](https://mahmoud-nb.github.io/surge-media/faq/) or the
[issues](https://github.com/mahmoud-nb/surge-media/issues). Report security issues privately, as described in
[`SECURITY.md`](SECURITY.md), never in a public issue.

## 18. Developing SurgeMedia

To work on SurgeMedia itself rather than install it: Node.js 24.15 or later (required by Nuxt 4 to build; running
the published package only needs Node.js 24), pnpm 12 (`corepack enable`) and Git.

```bash
git clone https://github.com/mahmoud-nb/surge-media.git && cd surge-media
pnpm install          # pnpm 12 runs only approved install scripts (allowBuilds in pnpm-workspace.yaml)
pnpm db:init          # database (SQLite by default), migrations, secrets in apps/core/.env
pnpm dev              # http://localhost:3000 (add the bootstrap variables to apps/core/.env first)
```

Before proposing a change: `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm i18n:check` (every text exists in
French and English). Commit messages follow [Conventional Commits](https://www.conventionalcommits.org). Conventions,
pull requests and the Contributor License Agreement: [CONTRIBUTING.md](CONTRIBUTING.md).

## 19. License and support

SurgeMedia is source-available under the **Business Source License 1.1** (`BUSL-1.1`), not an open source
license:

- development, testing and evaluation are free for everyone;
- production use is free, except when the organization using it (with its affiliates) had more than
  **USD 500,000** of gross revenue in its last completed fiscal year, when SurgeMedia is offered to third
  parties as a competing hosted service, or when a feature that requires a license key is used in production
  without a valid key (these cases require a commercial license);
- each version becomes available under the Apache License 2.0 three years after its first release.

**Single sign-on (§ 7.18) requires a license key** in production, whatever your revenue; it is free for development,
testing and evaluation. It is the only such feature today: the
[license page](https://mahmoud-nb.github.io/surge-media/license/) keeps the list.
A commercial license is installed in **Settings › License** or with `NUXT_LICENSE_KEY` (§ 7.10); media delivery,
the API and the administration never depend on it. The same page records the declared use of the instance and
can prepare an optional registration email (§ 7.10).

The [LICENSE](LICENSE) file is the only binding text. Commercial licenses, support with service levels and
installation assistance: see the [pricing page](https://mahmoud-nb.github.io/surge-media/pricing/) or write to
the contact given in the LICENSE file. Attach the report of `surge-media diagnose` (§ 17.1) to any support request.
