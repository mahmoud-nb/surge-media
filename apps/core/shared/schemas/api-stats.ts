import { z } from 'zod'
import { ANALYTICS_DIMENSIONS, ANALYTICS_PERIODS, MEDIA_COUNTERS, SPACE_COUNTERS, type SpaceCounter } from '../utils/analytics'
import { API_MAX_LIMIT } from '../utils/api'
import { doc } from './api'

/**
 * Statistiques de diffusion dans l'API v1 (architecture-analytics § 9.2, AN-2) : paramètres et représentations des
 * routes `…/stats` (portée `stats:read`). Mêmes compteurs que l'administration, à une minute près.
 */

/** Rang le plus profond accessible en pages dans les médias les plus servis. */
export const API_STATS_MEDIA_MAX_RANK = 1000
export const API_STATS_MEDIA_DEFAULT_LIMIT = 20
export const API_STATS_MEDIA_SORTS = ['requests', 'bytes'] as const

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
    .meta(doc('Classement : requêtes servies (`requests`, par défaut) ou octets envoyés (`bytes`).', 'Ranking: requests served (`requests`, default) or bytes sent (`bytes`).')),
  limit: z.coerce.number().int().min(1).max(API_MAX_LIMIT).default(API_STATS_MEDIA_DEFAULT_LIMIT)
    .meta(doc(`Médias par page (${API_STATS_MEDIA_DEFAULT_LIMIT} par défaut, ${API_MAX_LIMIT} au plus).`, `Media items per page (${API_STATS_MEDIA_DEFAULT_LIMIT} by default, ${API_MAX_LIMIT} at most).`)),
  cursor: z.string().min(1).max(512).optional()
    .meta(doc(`Curseur \`nextCursor\` de la page précédente (même tri). Le classement s'arrête au rang ${API_STATS_MEDIA_MAX_RANK}.`, `\`nextCursor\` of the previous page (same sort). The ranking stops at rank ${API_STATS_MEDIA_MAX_RANK}.`)),
})

const COUNTER_DOCS: Record<SpaceCounter, [string, string]> = {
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
}

function counterShape<C extends SpaceCounter>(counters: readonly C[]) {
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
