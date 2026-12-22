import {
  addDays,
  addMonths,
  ANALYTICS_DAYS_KEPT,
  ANALYTICS_HOURS_KEPT,
  API_COUNTERS,
  apiCredentialKey,
  hourKey,
  MEDIA_COUNTERS,
  monthOfDay,
  REFERRER_SPECIAL,
  SPACE_COUNTERS,
  type AnalyticsDimension,
  type ApiTotals,
  type MediaTotals,
  type SpaceTotals,
} from '../../shared/utils/analytics'
import { createAnalyticsCalendar } from '../../server/lib/analytics/calendar'
import { emptyApiTotals, emptyMediaTotals, emptySpaceTotals, mediaSpace } from '../../server/lib/analytics/collector'
import type { SqlValue } from '../../server/lib/analytics/sql'

/**
 * Historique simulé de la démo (.claude/architecture-analytics.md § 11, AN22) : une année plausible de statistiques
 * pour le contenu de référence, jusqu'à l'instant de la restauration. Écrit par `surge-media demo restore` quand
 * l'instantané a été capturé avec `--with-stats` : généré à chaque remise à zéro, il ne vieillit pas avec l'archive.
 *
 * Fonction pure et déterministe (graine tirée de l'identifiant de chaque média) : d'une remise à zéro à l'autre, les
 * mêmes médias restent en tête. Domaines de sites réservés à la documentation (RFC 2606).
 */

export interface DemoMedia {
  id: string
  projectId: string | null
  kind: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT'
  size: number
  duration: number | null
  private: boolean
  /** Vidéo préparée pour le streaming adaptatif : sans cela, aucune lecture en streaming n'est simulée. */
  streaming: boolean
}

export interface DemoStatsInput {
  now: number
  timeZone: string
  media: readonly DemoMedia[]
  /** Clés d'API des projets (secrètes et publiques). */
  credentials: readonly { id: string, type: 'secret' | 'publishable', projectId: string }[]
  /** Noms des préréglages utilisables par les médias. */
  presets: readonly string[]
}

export interface DemoStats {
  spaceUsage: SqlValue[][]
  mediaUsage: SqlValue[][]
  usageBreakdown: SqlValue[][]
  apiUsage: SqlValue[][]
  /** Dernière diffusion de chaque média servi (heure UTC) ; les autres paraissent « dormants ». */
  served: { id: string, hour: number }[]
}

/** Générateur pseudo-aléatoire (mulberry32) d'une graine textuelle : nombres de 0 inclus à 1 exclu. */
function randomFrom(seed: string): () => number {
  let state = 0x811C9DC5
  for (let index = 0; index < seed.length; index++) state = Math.imul(state ^ seed.charCodeAt(index), 0x01000193)
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Trafic selon l'heure (creux la nuit, sommet en fin d'après-midi) et le jour de la semaine (dimanche = 0). */
const HOURS = [2, 1, 1, 1, 1, 2, 3, 5, 8, 10, 11, 11, 10, 11, 12, 12, 12, 12, 11, 10, 9, 8, 6, 4]
const WEEKDAYS = [0.7, 1.05, 1.1, 1.1, 1.05, 1, 0.75]
const HOURS_TOTAL = HOURS.reduce((sum, value) => sum + value, 0)

type Weights = readonly (readonly [string, number])[]
const FORMATS: Record<DemoMedia['kind'], Weights> = {
  IMAGE: [['avif', 0.58], ['webp', 0.27], ['jpg', 0.12], ['png', 0.03]],
  VIDEO: [['mp4', 0.4], ['m3u8', 0.45], ['avif', 0.1], ['jpg', 0.05]],
  AUDIO: [['m4a', 0.8], ['mp3', 0.2]],
  DOCUMENT: [['pdf', 1]],
}
const FORMATS_WITHOUT_STREAMING: Weights = [['mp4', 0.85], ['avif', 0.1], ['jpg', 0.05]]
const TARGETS: Record<DemoMedia['kind'], Weights> = {
  IMAGE: [['transform', 0.62], ['preset', 0.28], ['original', 0.1]],
  VIDEO: [['stream', 0.45], ['rendition', 0.4], ['poster', 0.15]],
  AUDIO: [['original', 0.7], ['rendition', 0.3]],
  DOCUMENT: [['original', 1]],
}
const TARGETS_WITHOUT_STREAMING: Weights = [['rendition', 0.85], ['poster', 0.15]]

/**
 * Octets par requête des réponses légères d'une vidéo : affiche (cible, ou ses formats d'image) et liste HLS. Le reste
 * des octets revient aux fichiers vidéo ; les segments d'un streaming sont comptés en mp4, comme à la diffusion.
 */
const POSTER_BYTES = 60_000
const VIDEO_LIGHT_BYTES: Readonly<Record<string, number>> = { poster: POSTER_BYTES, avif: POSTER_BYTES, jpg: POSTER_BYTES, m3u8: 2_000 }
const REFERRERS: Weights = [['www.example.com', 0.46], ['blog.example.com', 0.17], ['shop.example.org', 0.14], ['docs.example.net', 0.08], [REFERRER_SPECIAL.direct, 0.12], [REFERRER_SPECIAL.app, 0.03]]
const COUNTRIES: Weights = [['FR', 0.41], ['BE', 0.09], ['CA', 0.08], ['CH', 0.07], ['US', 0.12], ['DE', 0.08], ['GB', 0.06], ['ES', 0.04], ['MA', 0.03], [REFERRER_SPECIAL.unknown, 0.02]]
const CLIENTS: Weights = [['browser', 0.93], ['credential', 0.05], ['tool', 0.02]]
const ROBOTS: Weights = [['google', 0.42], ['social', 0.24], ['bing', 0.14], ['seo', 0.12], ['other', 0.08]]
const ROUTES: readonly (readonly [route: string, share: number, averageMs: number])[] = [
  ['GET /projects/{projectId}/media', 0.55, 22],
  ['GET /projects/{projectId}/media/{mediaId}', 0.3, 9],
  ['GET /projects/{projectId}', 0.12, 6],
  ['GET /projects/{projectId}/folders', 0.03, 8],
]

/** Requêtes d'un jour moyen du média (popularité très inégale : quelques médias font l'essentiel). */
function popularity(media: DemoMedia): number {
  const random = randomFrom(media.id)()
  // Un média sur huit environ n'est plus demandé : le filtre « Non servis depuis 90 jours » a de quoi montrer.
  if (random > 0.88) return 0
  const weight = { IMAGE: 1, VIDEO: 0.45, AUDIO: 0.2, DOCUMENT: 0.15 }[media.kind]
  return (4 + 260 * (1 - random) ** 5) * weight
}

export function buildDemoStats(input: DemoStatsInput): DemoStats {
  const { dayKey } = createAnalyticsCalendar(input.timeZone)
  const localHour = new Intl.DateTimeFormat('en-US', { timeZone: input.timeZone, hour: 'numeric', hourCycle: 'h23' })
  const today = dayKey(input.now)
  const firstDay = addDays(today, -ANALYTICS_DAYS_KEPT)

  const spaces = new Map<string, SpaceTotals>()
  const mediaRows = new Map<string, MediaTotals>()
  const breakdowns = new Map<string, { requests: number, bytes: number }>()
  const api = new Map<string, ApiTotals>()
  const key = (...parts: (string | number)[]) => parts.join('\u0000')
  const entry = <T>(map: Map<string, T>, id: string, create: () => T): T => {
    let value = map.get(id)
    if (value === undefined) {
      value = create()
      map.set(id, value)
    }
    return value
  }

  /**
   * Une part des requêtes de chaque valeur, arrondie ; le reste va à la première. Octets au prorata des requêtes, sauf
   * pour les valeurs de `light` (octets par requête), servies d'abord.
   */
  function split(space: string, bucket: string, period: number, dimension: AnalyticsDimension, weights: Weights, requests: number, bytes = 0, light: Readonly<Record<string, number>> = {}) {
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
    const shares: [value: string, share: number][] = []
    let left = requests
    for (const [value, weight] of [...weights].reverse()) {
      const share = value === weights[0]![0] ? left : Math.min(left, Math.round(requests * weight / total))
      left -= share
      if (share > 0) shares.push([value, share])
    }
    const average = requests > 0 ? bytes / requests : 0
    const lightBytes = (value: string) => Math.min(light[value] ?? 0, average)
    const heavyRequests = shares.reduce((sum, [value, share]) => value in light ? sum : sum + share, 0)
    const heavyBytes = bytes - shares.reduce((sum, [value, share]) => sum + share * lightBytes(value), 0)
    for (const [value, share] of shares) {
      const row = entry(breakdowns, key(space, bucket, period, dimension, value), () => ({ requests: 0, bytes: 0 }))
      row.requests += share
      // Que des réponses légères : elles portent tous les octets.
      row.bytes += Math.round(share * (heavyRequests === 0 ? average : value in light ? lightBytes(value) : heavyBytes / heavyRequests))
    }
  }

  /** Compteurs d'un média pour `requests` requêtes. */
  function mediaTotals(media: DemoMedia, requests: number, random: () => number): MediaTotals {
    const totals = emptyMediaTotals()
    const near = (value: number, spread = 0.3) => Math.round(value * (1 - spread / 2 + random() * spread))
    totals.requests = requests
    totals.notModified = near(requests * 0.35)
    totals.bots = near(requests * 0.05)
    if (media.kind === 'IMAGE') {
      const sent = Math.min(media.size, 95_000)
      totals.bytes = near(requests * sent)
      totals.savedBytes = near(requests * 0.9 * (media.size - sent))
      totals.views = near(requests * 0.8)
    }
    else if (media.kind === 'DOCUMENT') {
      totals.bytes = near(requests * media.size)
    }
    else {
      totals.bytes = near(requests * media.size * 0.35)
      totals.streamStarts = media.kind === 'VIDEO' && media.streaming ? near(requests * 0.45) : 0
      totals.savedBytes = media.kind === 'VIDEO' ? near(requests * media.size * 0.12) : 0
      totals.views = near(requests * 0.85)
      totals.plays = Math.min(totals.views, near(requests * 0.6))
      totals.q25 = Math.floor(totals.plays * 0.82)
      totals.q50 = Math.floor(totals.plays * 0.66)
      totals.q75 = Math.floor(totals.plays * 0.52)
      totals.completions = Math.floor(totals.plays * 0.43)
      totals.watchSeconds = Math.round(totals.plays * (media.duration ?? 60) * 0.6)
      totals.playbackErrors = random() < 0.03 ? 1 : 0
    }
    if (media.private && random() < 0.3) totals.denied = 1 + Math.floor(random() * 3)
    if (random() < 0.05) totals.oldVersion = 1 + Math.floor(random() * 4)
    return totals
  }

  function add(media: DemoMedia, bucket: 'day' | 'month', period: number, totals: MediaTotals) {
    const space = mediaSpace(media.projectId)
    const spaceTotals = entry(spaces, key(space, bucket, period), emptySpaceTotals)
    for (const counter of MEDIA_COUNTERS) if (counter in spaceTotals) spaceTotals[counter as keyof SpaceTotals] += totals[counter]
    spaceTotals.generations += Math.floor(totals.requests * 0.01)
    mediaRows.set(key(media.id, space, bucket, period), totals)
    const direct = media.kind === 'VIDEO' && !media.streaming
    const light = media.kind === 'VIDEO' ? VIDEO_LIGHT_BYTES : {}
    split(space, bucket, period, 'format', direct ? FORMATS_WITHOUT_STREAMING : FORMATS[media.kind], totals.requests, totals.bytes, light)
    split(space, bucket, period, 'target', media.kind === 'IMAGE' && input.presets.length === 0 ? [['transform', 0.85], ['original', 0.15]] : direct ? TARGETS_WITHOUT_STREAMING : TARGETS[media.kind], totals.requests, totals.bytes, light)
    if (media.kind === 'IMAGE' && input.presets.length > 0) {
      split(space, bucket, period, 'preset', input.presets.slice(0, 6).map((name, index) => [name, 1 / (index + 1)] as const), Math.round(totals.requests * 0.28))
    }
    split(space, bucket, period, 'referrer', REFERRERS, totals.requests)
    split(space, bucket, period, 'country', COUNTRIES, totals.requests)
    split(space, bucket, period, 'client', CLIENTS, totals.requests)
    split(space, bucket, period, 'robot', ROBOTS, totals.bots)
    if (totals.denied > 0) split(space, bucket, period, 'error', [['SIGNATURE_EXPIRED', 0.8], ['MEDIA_FORBIDDEN', 0.2]], totals.denied)
  }

  // Part déjà écoulée de la journée en cours, d'après la courbe des heures.
  const hourNow = Number(localHour.format(input.now))
  const elapsed = (HOURS.slice(0, hourNow).reduce((sum, value) => sum + value, 0) + HOURS[hourNow]! * (input.now % 3_600_000) / 3_600_000) / HOURS_TOTAL

  const days: { day: number, factor: number }[] = []
  for (let day = firstDay, index = 0; day <= today; day = addDays(day, 1), index++) {
    const weekday = new Date(Date.UTC(Math.floor(day / 10_000), Math.floor(day / 100) % 100 - 1, day % 100)).getUTCDay()
    const growth = 0.75 + 0.5 * index / ANALYTICS_DAYS_KEPT
    days.push({ day, factor: WEEKDAYS[weekday]! * growth * (0.88 + randomFrom(`day:${day}`)() * 0.24) * (day === today ? elapsed : 1) })
  }
  // Mois cumulés : ceux d'avant les jours gardés. Le premier mois gardé à la journée n'en a qu'une partie ici.
  const firstMonth = monthOfDay(firstDay)
  const months = Array.from({ length: 10 }, (_, index) => {
    const month = addMonths(firstMonth, -index)
    return { month, days: index === 0 ? firstDay % 100 - 1 : 30, growth: 0.75 * 0.93 ** index }
  }).filter(({ days }) => days > 0)

  const served: DemoStats['served'] = []
  for (const media of input.media) {
    const rate = popularity(media)
    if (rate <= 0) continue
    const random = randomFrom(`${media.id}:${firstDay}`)
    let last = false
    for (const { month, days, growth } of months) {
      const requests = Math.round(rate * days * growth * (0.85 + random() * 0.3))
      if (requests > 0) add(media, 'month', month, mediaTotals(media, requests, random))
    }
    for (const { day, factor } of days) {
      const requests = Math.round(rate * factor * (0.7 + random() * 0.6))
      if (requests <= 0) continue
      add(media, 'day', day, mediaTotals(media, requests, random))
      last = true
    }
    if (last) served.push({ id: media.id, hour: hourKey(input.now - Math.floor(random() * 6) * 3_600_000) })
  }

  // Appels de l'API : chaque clé d'un projet, à la journée.
  for (const credential of input.credentials) {
    const id = apiCredentialKey(credential.type, credential.id)
    const rate = 60 + 500 * randomFrom(id)()
    for (const { day, factor } of days) {
      for (const [route, share, averageMs] of ROUTES) {
        const requests = Math.round(rate * factor * share)
        if (requests <= 0) continue
        const totals = entry(api, key(`project:${credential.projectId}`, 'day', day, id, route, 200), emptyApiTotals)
        totals.requests += requests
        totals.durationMs += Math.round(requests * averageMs)
        totals.under100 += Math.floor(requests * 0.985)
        totals.under500 += Math.floor(requests * 0.999)
        totals.under2000 += requests
      }
    }
  }

  // Heures : chaque jour des 48 dernières heures réparti selon la même courbe.
  const byHour = <C extends string>(totals: Record<C, number>, counters: readonly C[], share: number) => counters.map(counter => Math.round(totals[counter] * share))
  const hourly: { hour: number, day: number, share: number }[] = []
  for (let index = 0; index < ANALYTICS_HOURS_KEPT; index++) {
    const at = input.now - index * 3_600_000
    const day = dayKey(at)
    const weight = HOURS[Number(localHour.format(at))]! * (index === 0 ? (input.now % 3_600_000) / 3_600_000 : 1) / HOURS_TOTAL
    hourly.push({ hour: hourKey(at), day, share: day === today ? (elapsed > 0 ? weight / elapsed : 0) : weight })
  }

  const spaceUsage: SqlValue[][] = []
  for (const [id, totals] of spaces) {
    const [space, bucket, period] = id.split('\u0000') as [string, string, string]
    spaceUsage.push([space, bucket, Number(period), ...SPACE_COUNTERS.map(counter => totals[counter])])
    if (bucket !== 'day') continue
    for (const slot of hourly) if (slot.day === Number(period)) spaceUsage.push([space, 'hour', slot.hour, ...byHour(totals, SPACE_COUNTERS, slot.share)])
  }
  const apiUsage: SqlValue[][] = []
  for (const [id, totals] of api) {
    const [space, bucket, period, credential, route, status] = id.split('\u0000') as [string, string, string, string, string, string]
    apiUsage.push([space, bucket, Number(period), credential, route, Number(status), ...API_COUNTERS.map(counter => totals[counter])])
    for (const slot of hourly) if (slot.day === Number(period)) apiUsage.push([space, 'hour', slot.hour, credential, route, Number(status), ...byHour(totals, API_COUNTERS, slot.share)])
  }
  return {
    spaceUsage,
    mediaUsage: [...mediaRows].map(([id, totals]) => {
      const [mediaId, space, bucket, period] = id.split('\u0000') as [string, string, string, string]
      return [mediaId, space, bucket, Number(period), ...MEDIA_COUNTERS.map(counter => totals[counter])]
    }),
    usageBreakdown: [...breakdowns].map(([id, row]) => {
      const [space, bucket, period, dimension, value] = id.split('\u0000') as [string, string, string, string, string]
      return [space, bucket, Number(period), dimension, value, row.requests, row.bytes]
    }),
    apiUsage,
    served,
  }
}
