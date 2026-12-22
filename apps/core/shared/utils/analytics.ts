/**
 * Statistiques de diffusion (.claude/architecture-analytics.md) : constantes partagées par le serveur et
 * l'administration.
 */

/** Rétention des mois (jours) : défaut ≈ 13 mois, bornes de NUXT_ANALYTICS_RETENTION_DAYS (AN6). */
export const ANALYTICS_DEFAULT_RETENTION_DAYS = 395
export const ANALYTICS_MIN_RETENTION_DAYS = 30
export const ANALYTICS_MAX_RETENTION_DAYS = 1100

/** Heures gardées (espaces) et jours gardés avant le cumul en mois. */
export const ANALYTICS_HOURS_KEPT = 48
export const ANALYTICS_DAYS_KEPT = 90

/** Média « dormant » : pas servi depuis ce nombre de jours (filtre du navigateur de médias, AN13). */
export const ANALYTICS_DORMANT_DAYS = 90

/** Valeurs distinctes au plus par dimension, espace et jour ; au-delà « (autres) ». */
export const ANALYTICS_MAX_VALUES = 200
export const ANALYTICS_OTHER_VALUE = '(autres)'

/** Périodes de la page Statistiques ; 24 h = espaces seulement (tranches d'une heure). */
export const ANALYTICS_PERIODS = ['24h', '7d', '30d', '90d', '12m'] as const
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]

export function isAnalyticsPeriod(value: unknown): value is AnalyticsPeriod {
  return typeof value === 'string' && (ANALYTICS_PERIODS as readonly string[]).includes(value)
}

/**
 * Répartitions d'un espace (UsageBreakdown.dimension). `country` : code ISO du pays, seulement avec une base GeoIP
 * locale (NUXT_ANALYTICS_GEOIP_DB, AN21).
 */
export const ANALYTICS_DIMENSIONS = ['format', 'target', 'preset', 'referrer', 'country', 'error', 'robot', 'client'] as const
export type AnalyticsDimension = (typeof ANALYTICS_DIMENSIONS)[number]

export function isAnalyticsDimension(value: unknown): value is AnalyticsDimension {
  return typeof value === 'string' && (ANALYTICS_DIMENSIONS as readonly string[]).includes(value)
}

/** Valeurs spéciales de la dimension `referrer` (§ 5.2), traduites par l'interface. */
export const REFERRER_SPECIAL = {
  ip: '(adresse IP)',
  admin: '(administration)',
  app: '(application)',
  direct: '(direct ou masqué)',
  unknown: '(inconnu)',
} as const

/** Pays d'une adresse absente de la base GeoIP (réseau privé, plage inconnue) ; même valeur que pour un site. */
export const COUNTRY_UNKNOWN = REFERRER_SPECIAL.unknown

/** Contenus de l'export CSV (AN-4) : série de l'espace, médias, répartitions. */
export const STATS_EXPORTS = ['series', 'media', 'breakdowns'] as const
export type StatsExport = (typeof STATS_EXPORTS)[number]

/** Médias les plus servis de la page Statistiques : nombre renvoyé, et nombre affiché avant « Afficher plus ». */
export const STATS_TOP_MEDIA_MAX = 50
export const STATS_TOP_MEDIA_SHOWN = 25

/** Médias au plus dans un export. */
export const STATS_EXPORT_MAX_MEDIA = 5000

/** Classements des médias les plus servis (administration, API v1) ; vues et lectures : signal des composants. */
export const TOP_MEDIA_SORTS = ['requests', 'bytes', 'views', 'plays'] as const
export type TopMediaSort = (typeof TOP_MEDIA_SORTS)[number]

/** Compteurs du signal des composants (AN-3), écrits pour l'espace et pour le média. */
export const SIGNAL_COUNTERS = ['views', 'plays', 'completions', 'watchSeconds'] as const

/** Compteurs d'un espace (SpaceUsage) : diffusion (AN-1) puis signal des composants (AN-3). */
export const SPACE_COUNTERS = ['requests', 'notModified', 'bytes', 'savedBytes', 'streamStarts', 'bots', 'oldVersion', 'trashed', 'denied', 'generations', ...SIGNAL_COUNTERS] as const
export type SpaceCounter = (typeof SPACE_COUNTERS)[number]

/** Compteurs d'un média (MediaUsage) : diffusion (AN-1) puis signal des composants, quartiles et erreurs compris (AN-3). */
export const MEDIA_COUNTERS = ['requests', 'notModified', 'bytes', 'savedBytes', 'streamStarts', 'bots', 'oldVersion', 'trashed', 'denied', 'views', 'plays', 'q25', 'q50', 'q75', 'completions', 'watchSeconds', 'playbackErrors'] as const
export type MediaCounter = (typeof MEDIA_COUNTERS)[number]

/** Tout compteur d'espace ou de média. */
export type UsageCounter = SpaceCounter | MediaCounter

export type SpaceTotals = Record<SpaceCounter, number>
export type MediaTotals = Record<MediaCounter, number>

// ─── Appels de l'API v1 (AN-2) ─────────────────────────────────────────────────

/** Compteurs d'un appel de l'API v1 (ApiUsage) ; les `under*` sont cumulés (100 ms ⊂ 500 ms ⊂ 2 s). */
export const API_COUNTERS = ['requests', 'durationMs', 'under100', 'under500', 'under2000'] as const
export type ApiCounter = (typeof API_COUNTERS)[number]
export type ApiTotals = Record<ApiCounter, number>

/** Espace d'un appel qui n'atteint aucun projet (`/me`, liste des projets, refus). */
export const API_INSTANCE_SPACE = 'instance'

/** Identifiant absent ou refusé. */
export const API_NO_CREDENTIAL = 'none'

/** Gabarit d'un appel refusé avant de trouver sa route (authentification, débit) : « GET * ». */
export const API_UNROUTED = '*'

/** Méthodes comptées telles quelles ; les autres deviennent « OTHER ». */
export const API_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** Jours de l'indication « Appels (7 j) » des clés et des jetons, et de l'avertissement avant une révocation. */
export const API_RECENT_DAYS = 7

export const API_USAGE_PERIODS = ['24h', '7d', '30d', '90d'] as const
export type ApiUsagePeriod = (typeof API_USAGE_PERIODS)[number]

/** Clé d'identifiant de ApiUsage : `<type>:<id>` (jeton délégué : id de son émetteur). */
export function apiCredentialKey(type: string, id: string): string {
  return `${type}:${id}`
}

/** Clés possibles d'un identifiant opaque : présenté lui-même, ou émetteur de jetons délégués. */
export function apiCredentialKeys(type: string, id: string): string[] {
  return type === 'publishable' ? [apiCredentialKey(type, id)] : [apiCredentialKey(type, id), apiCredentialKey('delegated', id)]
}

// ─── Tranches (entiers AAAAMMJJHH, AAAAMMJJ, AAAAMM) ──────────────────────────

/** Heure UTC d'un instant : `AAAAMMJJHH`. */
export function hourKey(ms: number): number {
  const date = new Date(ms)
  return ((date.getUTCFullYear() * 100 + date.getUTCMonth() + 1) * 100 + date.getUTCDate()) * 100 + date.getUTCHours()
}

/** Début (ms UTC) d'une heure `AAAAMMJJHH`. */
export function hourStart(key: number): number {
  const hour = key % 100
  const day = Math.floor(key / 100)
  return Date.UTC(Math.floor(day / 10_000), Math.floor(day / 100) % 100 - 1, day % 100, hour)
}

/** Mois d'un jour `AAAAMMJJ` : `AAAAMM`. */
export function monthOfDay(day: number): number {
  return Math.floor(day / 100)
}

/** Jour `AAAAMMJJ` décalé de `days` jours (calendrier, sans fuseau). */
export function addDays(day: number, days: number): number {
  const date = new Date(Date.UTC(Math.floor(day / 10_000), Math.floor(day / 100) % 100 - 1, day % 100 + days))
  return (date.getUTCFullYear() * 100 + date.getUTCMonth() + 1) * 100 + date.getUTCDate()
}

/** Mois `AAAAMM` décalé de `months` mois. */
export function addMonths(month: number, months: number): number {
  const index = Math.floor(month / 100) * 12 + (month % 100 - 1) + months
  return Math.floor(index / 12) * 100 + (index % 12) + 1
}

/** Jour `AAAAMMJJ` → date ISO `AAAA-MM-JJ` (étiquettes, CSV). */
export function dayIso(day: number): string {
  return `${Math.floor(day / 10_000)}-${String(Math.floor(day / 100) % 100).padStart(2, '0')}-${String(day % 100).padStart(2, '0')}`
}

/** Mois `AAAAMM` → `AAAA-MM`. */
export function monthIso(month: number): string {
  return `${Math.floor(month / 100)}-${String(month % 100).padStart(2, '0')}`
}

/** Jour `AAAA-MM-JJ` → clé `AAAAMMJJ` ; null si la date n'existe pas. */
export function parseDayIso(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return year * 10_000 + month * 100 + day
}

/**
 * Bornes d'un effacement « avant le jour J » : jours < J, heures avant J à 0 h UTC, mois entièrement antérieurs au
 * mois de J (un mois commencé avant J et déjà cumulé est gardé).
 */
export function purgeBounds(beforeDay: number): { day: number, hour: number, month: number } {
  return { day: beforeDay, hour: beforeDay * 100, month: monthOfDay(beforeDay) }
}

/** Tables des statistiques (effacement, diagnostic). */
export const ANALYTICS_TABLES = ['SpaceUsage', 'MediaUsage', 'UsageBreakdown', 'ApiUsage'] as const

// ─── Signal des composants (AN-3) ──────────────────────────────────────────────

/**
 * Événements envoyés par les composants (architecture-analytics § 4.2, § 7) : vue (visible à 50 % pendant 1 s), première
 * lecture, quartiles, fin, temps regardé (secondes), erreur de lecture.
 */
export const SIGNAL_EVENT_TYPES = ['view', 'play', 'q25', 'q50', 'q75', 'complete', 'watch', 'error'] as const
export type SignalEventType = (typeof SIGNAL_EVENT_TYPES)[number]

/** Compteur de média de chaque événement. */
export const SIGNAL_EVENT_COUNTERS: Record<SignalEventType, MediaCounter> = {
  view: 'views',
  play: 'plays',
  q25: 'q25',
  q50: 'q50',
  q75: 'q75',
  complete: 'completions',
  watch: 'watchSeconds',
  error: 'playbackErrors',
}

/** Corps d'un lot : 16 Kio et 100 événements au plus ; 60 lots par minute par identifiant et adresse. */
export const SIGNAL_MAX_BODY_BYTES = 16_384
export const SIGNAL_MAX_EVENTS = 100
export const SIGNAL_BATCHES_PER_MINUTE = 60

/** Échantillonnage accepté (`sampleRate`) : de 1 % à 100 %. */
export const SIGNAL_MIN_SAMPLE_RATE = 0.01

/** Doublons écartés pendant 30 min (une vue, une lecture, un quartile par adresse, média et événement). */
export const SIGNAL_DEDUPE_MS = 30 * 60_000
