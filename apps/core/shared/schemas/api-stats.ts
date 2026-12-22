import { z } from 'zod'
import {
  ANALYTICS_DIMENSIONS,
  ANALYTICS_PERIODS,
  MEDIA_COUNTERS,
  SIGNAL_EVENT_TYPES,
  SIGNAL_MAX_EVENTS,
  SIGNAL_MIN_SAMPLE_RATE,
  SPACE_COUNTERS,
  TOP_MEDIA_SORTS,
  type UsageCounter,
} from '../utils/analytics'
import { API_MAX_LIMIT } from '../utils/api'
import { doc } from './api'

/**
 * Statistiques de diffusion dans l'API v1 (architecture-analytics § 9.2, AN-2) : paramètres et représentations des
 * routes `…/stats` (portée `stats:read`). Mêmes compteurs que l'administration, à une minute près.
 */

/** Rang le plus profond accessible en pages dans les médias les plus servis. */
export const API_STATS_MEDIA_MAX_RANK = 1000
export const API_STATS_MEDIA_DEFAULT_LIMIT = 20
export const API_STATS_MEDIA_SORTS = TOP_MEDIA_SORTS

/** Valeurs spéciales des répartitions, telles que l'API les renvoie (stables, en anglais). */
export const API_STATS_SPECIAL_VALUES = ['(other)', '(ip-address)', '(administration)', '(app)', '(direct)', '(unknown)'] as const

const periodParameter = z.enum(ANALYTICS_PERIODS).default('30d').meta(doc(
  'Période : 24 dernières heures (par heure UTC), 7, 30 ou 90 derniers jours (par jour du fuseau des statistiques), 12 derniers mois (par mois). 30 jours par défaut.',
  'Period: last 24 hours (per UTC hour), last 7, 30 or 90 days (per day of the statistics time zone), last 12 months (per month). 30 days by default.',
))

export const apiStatsQuerySchema = z.object({ period: periodParameter })

export const apiStatsMediaQuerySchema = z.object({
  period: periodParameter,
  sort: z.enum(API_STATS_MEDIA_SORTS).default('requests')
    .meta(doc(
      'Classement : requêtes servies (`requests`, par défaut), octets envoyés (`bytes`), vues ou lectures signalées par les composants (`views`, `plays` : seulement les médias qui en ont).',
      'Ranking: requests served (`requests`, default), bytes sent (`bytes`), views or playbacks reported by the components (`views`, `plays`: only the media items that have some).',
    )),
  limit: z.coerce.number().int().min(1).max(API_MAX_LIMIT).default(API_STATS_MEDIA_DEFAULT_LIMIT)
    .meta(doc(`Médias par page (${API_STATS_MEDIA_DEFAULT_LIMIT} par défaut, ${API_MAX_LIMIT} au plus).`, `Media items per page (${API_STATS_MEDIA_DEFAULT_LIMIT} by default, ${API_MAX_LIMIT} at most).`)),
  cursor: z.string().min(1).max(512).optional()
    .meta(doc(`Curseur \`nextCursor\` de la page précédente (même tri). Le classement s'arrête au rang ${API_STATS_MEDIA_MAX_RANK}.`, `\`nextCursor\` of the previous page (same sort). The ranking stops at rank ${API_STATS_MEDIA_MAX_RANK}.`)),
})

const COUNTER_DOCS: Record<UsageCounter, [string, string]> = {
  requests: ['Requêtes servies : réponses 200, et 206 commençant à l\'octet 0 (hors robots, segments HLS, pistes de texte, `HEAD` et aperçus de l\'administration).', 'Requests served: 200 answers, and 206 answers starting at byte 0 (robots, HLS segments, text tracks, `HEAD` and administration previews excluded).'],
  notModified: ['Revalidations (réponses 304).', 'Revalidations (304 answers).'],
  bytes: ['Octets réellement envoyés, toutes réponses comprises (plages, segments HLS, robots).', 'Bytes actually sent, every answer included (ranges, HLS segments, robots).'],
  savedBytes: ['Bande passante évitée par les dérivés d\'images et les rendus vidéo, par rapport à l\'original.', 'Bandwidth saved by image derivatives and video renditions, compared with the original.'],
  streamStarts: ['Lectures en streaming adaptatif : réponses 200 et 304 de la liste principale HLS.', 'Adaptive streaming playbacks: 200 and 304 answers of the HLS master playlist.'],
  bots: ['Requêtes de robots connus (hors requêtes servies).', 'Requests from known robots (not in requests served).'],
  oldVersion: ['Ancienne version demandée (redirection 302 vers la version courante).', 'Old version requested (302 redirect to the current version).'],
  trashed: ['Média de la corbeille demandé (404).', 'Media item in the trash requested (404).'],
  denied: ['Refus d\'un média connu (401, 403, 429, 503).', 'Refusals of a known media item (401, 403, 429, 503).'],
  generations: ['Dérivés générés (à la demande ou d\'avance).', 'Derivatives generated (on demand or ahead).'],
  views: ['Vues signalées par les composants : image, vignette ou lecteur visible à 50 % pendant 1 s (une fois par élément et par page). 0 sans le signal des composants.', 'Views reported by the components: image, thumbnail or player visible at 50% for 1 s (once per element and page). 0 without the component signal.'],
  plays: ['Premières lectures signalées par les lecteurs vidéo et audio.', 'First playbacks reported by the video and audio players.'],
  q25: ['Lectures ayant atteint 25 % de la durée.', 'Playbacks that reached 25% of the duration.'],
  q50: ['Lectures ayant atteint 50 % de la durée.', 'Playbacks that reached 50% of the duration.'],
  q75: ['Lectures ayant atteint 75 % de la durée.', 'Playbacks that reached 75% of the duration.'],
  completions: ['Lectures terminées (fin du média, ou 98 % de la durée).', 'Playbacks completed (end of the media, or 98% of the duration).'],
  watchSeconds: ['Temps regardé ou écouté, en secondes (plages réellement lues, bornées par la durée du média).', 'Time watched or listened to, in seconds (ranges actually played, bounded by the media duration).'],
  playbackErrors: ['Erreurs de lecture signalées par les lecteurs (`MediaError`).', 'Playback errors reported by the players (`MediaError`).'],
}

function counterShape<C extends UsageCounter>(counters: readonly C[]) {
  return Object.fromEntries(counters.map(counter => [counter, z.number().int().meta(doc(COUNTER_DOCS[counter][0], COUNTER_DOCS[counter][1]))])) as Record<C, z.ZodNumber>
}

const periodLabel = z.string().meta(doc(
  'Début de la tranche : heure UTC (`2026-12-21T10:00:00.000Z`), jour (`2026-12-21`) ou mois (`2026-12`) du fuseau des statistiques.',
  'Start of the slice: UTC hour (`2026-12-21T10:00:00.000Z`), day (`2026-12-21`) or month (`2026-12`) of the statistics time zone.',
))
const timeZoneField = z.string().meta(doc('Fuseau des jours et des mois (IANA, variable `NUXT_ANALYTICS_TIMEZONE`).', 'Time zone of days and months (IANA, `NUXT_ANALYTICS_TIMEZONE` variable).'))

export const apiStatsTotalsSchema = z.object(counterShape(SPACE_COUNTERS))
export const apiStatsPointSchema = z.object({ period: periodLabel, ...counterShape(SPACE_COUNTERS) })

export const apiStatsSchema = z.object({
  period: z.enum(ANALYTICS_PERIODS),
  interval: z.enum(['hour', 'day', 'month']).meta(doc('Tranche des points de la série.', 'Slice of the series points.')),
  timeZone: timeZoneField,
  totals: apiStatsTotalsSchema,
  series: z.array(apiStatsPointSchema).meta(doc('Un point par tranche, du plus ancien au plus récent (tranches vides comprises).', 'One point per slice, oldest first (empty slices included).')),
})

export const apiStatsMediaItemSchema = z.object({
  mediaId: z.string().meta(doc('Identifiant du média (relire le média par `GET …/media/{mediaId}` ; il peut avoir été supprimé depuis).', 'Media item id (read it with `GET …/media/{mediaId}`; it may have been deleted since).')),
  ...counterShape(MEDIA_COUNTERS),
})

export const apiStatsMediaListSchema = z.object({
  items: z.array(apiStatsMediaItemSchema),
  nextCursor: z.string().nullable(),
})

const breakdownCounts = {
  requests: z.number().int().meta(doc('Requêtes servies (le format, la cible et le site comptent aussi les octets).', 'Requests served (format, target and site also count bytes).')),
  bytes: z.number().int().meta(doc('Octets envoyés (formats et cibles seulement ; 0 ailleurs).', 'Bytes sent (formats and targets only; 0 elsewhere).')),
}

export const apiStatsBreakdownSchema = z.object({
  dimension: z.enum(ANALYTICS_DIMENSIONS),
  values: z.array(z.object({
    value: z.string().meta(doc(
      'Valeur : format (`webp`), cible (`original`, `preset`, `transform`, `rendition`, `poster`, `track`, `stream`), préréglage, domaine du site, code de refus, robot ou famille de client (`browser`, `robot`, `tool`, `credential` : appel portant un identifiant d\'API). Valeurs spéciales : `(other)` (au-delà des 20 premières, ou des 200 valeurs gardées par jour), `(ip-address)`, `(administration)`, `(app)`, `(direct)`, `(unknown)`.',
      'Value: format (`webp`), target (`original`, `preset`, `transform`, `rendition`, `poster`, `track`, `stream`), preset, site domain, refusal code, robot or client family (`browser`, `robot`, `tool`, `credential`: call carrying an API credential). Special values: `(other)` (beyond the first 20, or the 200 values kept per day), `(ip-address)`, `(administration)`, `(app)`, `(direct)`, `(unknown)`.',
    )),
    ...breakdownCounts,
  })).meta(doc('20 premières valeurs par requêtes, puis `(other)`.', 'First 20 values by requests, then `(other)`.')),
  total: z.object(breakdownCounts),
})

export const apiMediaStatsSchema = z.object({
  mediaId: z.string(),
  timeZone: timeZoneField,
  totals: z.object(counterShape(MEDIA_COUNTERS)),
  series: z.array(z.object({ period: periodLabel, ...counterShape(MEDIA_COUNTERS) })).meta(doc('30 derniers jours, un point par jour.', 'Last 30 days, one point per day.')),
  lastServedAt: z.string().nullable().meta(doc('Dernière diffusion, à l\'heure près (début de l\'heure, UTC) ; null si jamais servi ou statistiques effacées.', 'Last delivery, to the hour (start of the hour, UTC); null if never served or statistics erased.')),
})

// ─── Signal des composants (AN-3) ──────────────────────────────────────────────

/** Un événement du signal ; un événement invalide est ignoré sans faire échouer le lot. */
export const apiSignalEventSchema = z.object({
  type: z.enum(SIGNAL_EVENT_TYPES).meta(doc(
    'Événement : `view` (visible à 50 % pendant 1 s), `play` (première lecture), `q25`, `q50`, `q75` (quartiles atteints), `complete` (fin ou 98 %), `watch` (temps lu, avec `seconds`), `error` (erreur de lecture). Les lectures, quartiles, temps et erreurs ne valent que pour une vidéo ou un son.',
    'Event: `view` (visible at 50% for 1 s), `play` (first playback), `q25`, `q50`, `q75` (quartiles reached), `complete` (end or 98%), `watch` (time played, with `seconds`), `error` (playback error). Playbacks, quartiles, time and errors only apply to a video or audio item.',
  )),
  mediaId: z.string().min(1).max(64).meta(doc('Média du projet (un média inconnu, d\'un autre projet ou à la corbeille est ignoré).', 'Media item of the project (an unknown item, one of another project or in the trash is ignored).')),
  seconds: z.number().int().min(1).max(86_400).optional().meta(doc('Secondes lues depuis le dernier envoi (`watch` seulement), bornées par la durée du média.', 'Seconds played since the last send (`watch` only), bounded by the media duration.')),
})
export type ApiSignalEvent = z.infer<typeof apiSignalEventSchema>

/** Corps de `POST …/events` (JSON, envoyé en `text/plain` par `sendBeacon`). */
export const apiSignalBodySchema = z.object({
  key: z.string().max(256).optional().meta(doc('Clé publique du projet (`sm_pk_…`) ; `sendBeacon` n\'envoie aucun en-tête choisi.', 'Publishable key of the project (`sm_pk_…`); `sendBeacon` sends no chosen header.')),
  token: z.string().max(4096).optional().meta(doc('Jeton délégué du projet (`sm_dt_…`), à la place de `key` ; ou en-tête `Authorization` avec `fetch(…, { keepalive: true })`.', 'Delegated token of the project (`sm_dt_…`), instead of `key`; or `Authorization` header with `fetch(…, { keepalive: true })`.')),
  sampleRate: z.number().min(SIGNAL_MIN_SAMPLE_RATE).max(1).optional().meta(doc('Part des pages qui envoient le signal (0,01 à 1 ; 1 par défaut) : chaque compteur est multiplié par `1 / sampleRate`, puis arrondi.', 'Share of pages that send the signal (0.01 to 1; 1 by default): each counter is multiplied by `1 / sampleRate`, then rounded.')),
  events: z.array(apiSignalEventSchema).max(SIGNAL_MAX_EVENTS).meta(doc(`${SIGNAL_MAX_EVENTS} événements au plus par lot (corps de 16 Kio au plus).`, `${SIGNAL_MAX_EVENTS} events at most per batch (body of 16 KiB at most).`)),
})
