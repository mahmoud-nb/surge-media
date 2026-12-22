import type { H3Event } from 'h3'
import type { AnalyticsDimension } from '#shared/utils/analytics'
import { readDatabaseEnv } from '#shared/database'
import { createAnalyticsCalendar } from './calendar'
import { createRequestClassifier, type ClientClass } from './classify'
import { createAnalyticsCollector, mediaSpace, type AnalyticsCollector } from './collector'
import { flushBatches, type FlushReport } from './flush'
import { createGeoipReader, type GeoipReader } from './geoip'
import { recordDeliveryBytes, recordVariantGeneration, useMetrics } from '../metrics/registry'
import { DEFAULT_ANALYTICS_PREFERENCES, readAnalyticsPreferences, useAnalyticsSettings, type AnalyticsPreferences } from './settings'

/**
 * Comptage de la diffusion (architecture-analytics § 6.2) : appelé par `/m/` et la génération des dérivés, sans
 * `await` ni accès à la base. Jamais compté : `HEAD`, aperçus de l'administration (lien signé « admin », ou page de
 * l'administration de cette instance d'après l'en-tête Referer), et tout quand NUXT_ANALYTICS_ENABLED=off.
 */

interface AnalyticsState {
  collector: AnalyticsCollector
  classifier: ReturnType<typeof createRequestClassifier>
  siteHost: string | null
  geoip: GeoipReader
  preferences: AnalyticsPreferences
}

let state: AnalyticsState | null | undefined

function siteHostOf(siteUrl: string): string | null {
  try {
    return siteUrl ? new URL(siteUrl).host.toLowerCase() : null
  }
  catch {
    return null
  }
}

/** État du processus ; null quand les statistiques sont coupées. */
export function useAnalytics(): AnalyticsState | null {
  if (state !== undefined) return state
  const settings = useAnalyticsSettings()
  if (!settings.enabled) {
    state = null
    return state
  }
  const siteHost = siteHostOf(String(useRuntimeConfig().siteUrl ?? ''))
  state = {
    collector: createAnalyticsCollector(createAnalyticsCalendar(settings.timeZone)),
    classifier: createRequestClassifier(siteHost ? siteHost.replace(/:\d+$/, '') : null),
    siteHost,
    geoip: createGeoipReader(settings.geoipDb, message => console.warn(`[surge-media] ${message}`)),
    preferences: DEFAULT_ANALYTICS_PREFERENCES,
  }
  return state
}

/** Fichier servi, pour les répartitions. */
export type DeliveryTargetKind = 'original' | 'preset' | 'transform' | 'rendition' | 'poster' | 'track' | 'stream'

export interface DeliveryInfo {
  media: { id: string, projectId: string | null, kind: string, size: number }
  target: DeliveryTargetKind
  /** Nom du préréglage (dimension `preset`). */
  preset?: string
  /** Extension du fichier servi (dimension `format`). */
  format: string
  /** Requête comptée ; sinon octets seulement (segments HLS, pistes de texte). */
  counted: boolean
  /** Liste principale HLS : une lecture (200 et 304). */
  streamStart?: boolean
  /** Bande passante évitée : dérivé d'une image ou rendu vidéo, envoyé en entier. */
  saving: boolean
}

export interface DeliveryTracker {
  /** Réponse 304. */
  notModified: () => void
  /** Réponse 200 ou 206 : `start` = premier octet (une plage qui ne commence pas à 0 n'est pas une requête). */
  begin: (start: number) => void
  /** Octets réellement envoyés, à la fermeture de la réponse. */
  sent: (bytes: number, complete: boolean) => void
}

/** Requête qui vient d'une page de l'administration de cette instance (aperçus des médias publics). */
function fromAdministration(referer: string | undefined, host: string): boolean {
  if (!referer) return false
  const start = referer.indexOf('://')
  if (start < 0) return false
  const end = referer.indexOf('/', start + 3)
  return referer.slice(start + 3, end < 0 ? undefined : end).toLowerCase() === host
}

/** Bande passante évitée par une réponse complète d'un dérivé ou d'un rendu. */
function savedBytes(info: DeliveryInfo, bytes: number, complete: boolean): number {
  return info.saving && complete ? Math.max(0, info.media.size - bytes) : 0
}

/** Octets seulement, pour `/metrics` (statistiques coupées ou réponse non comptée) ; null sans métriques. */
function metricsOnlyTracker(info: DeliveryInfo): DeliveryTracker | null {
  if (!useMetrics()) return null
  return {
    notModified() {},
    begin() {},
    sent(bytes, complete) {
      recordDeliveryBytes(info.target, bytes, savedBytes(info, bytes, complete))
    },
  }
}

/**
 * Suivi d'une réponse de diffusion ; null = rien à compter (statistiques coupées, HEAD, aperçu de l'administration,
 * et pas de métriques Prometheus). `adminPreview` : accès par lien signé « admin ». Les métriques comptent les octets
 * de toutes les réponses, aperçus compris (bande passante réelle).
 */
export function trackDelivery(event: H3Event, adminPreview: boolean, info: DeliveryInfo): DeliveryTracker | null {
  const analytics = useAnalytics()
  if (!analytics || adminPreview || event.method !== 'GET') return metricsOnlyTracker(info)
  const headers = event.node.req.headers
  const referer = headers.referer
  const host = analytics.siteHost ?? String(headers.host ?? '').toLowerCase()
  if (host && fromAdministration(referer, host)) return metricsOnlyTracker(info)

  const { collector, classifier, geoip, preferences } = analytics
  const space = mediaSpace(info.media.projectId)
  const mediaId = info.media.id
  const client: ClientClass = classifier.client(headers['user-agent'], Boolean(headers.authorization))
  const robot = client.family === 'robot'
  const breakdown = (dimension: AnalyticsDimension, value: string, requests: number, bytes: number) =>
    collector.breakdown(space, dimension, value, requests, bytes)

  const countRequest = () => {
    if (robot) {
      collector.add(space, mediaId, { bots: 1 })
      breakdown('robot', client.robot ?? 'other', 1, 0)
      return
    }
    collector.add(space, mediaId, { requests: 1, streamStarts: info.streamStart ? 1 : 0 }, true)
    breakdown('client', client.family, 1, 0)
    breakdown('format', info.format, 1, 0)
    breakdown('target', info.target, 1, 0)
    if (info.preset) breakdown('preset', info.preset, 1, 0)
    if (preferences.referrers) breakdown('referrer', classifier.referrer(referer), 1, 0)
    const country = geoip.country(getRequestIP(event))
    if (country) breakdown('country', country, 1, 0)
  }

  return {
    notModified() {
      if (robot) return
      collector.add(space, mediaId, { notModified: 1, streamStarts: info.streamStart ? 1 : 0 }, true)
    },
    begin(start) {
      if (info.counted && start === 0) countRequest()
    },
    sent(bytes, complete) {
      if (bytes <= 0) return
      const saving = savedBytes(info, bytes, complete)
      recordDeliveryBytes(info.target, bytes, saving)
      const saved = robot ? 0 : saving
      collector.add(space, mediaId, { bytes, savedBytes: saved })
      if (!robot) {
        breakdown('format', info.format, 0, bytes)
        breakdown('target', info.target, 0, bytes)
      }
    },
  }
}

/** Ancienne version demandée (302 vers la version courante). */
export function recordOldVersion(media: { id: string, projectId: string | null }): void {
  useAnalytics()?.collector.add(mediaSpace(media.projectId), media.id, { oldVersion: 1 })
}

/**
 * Refus d'un média connu : 404 d'un média de la corbeille, 401 / 403 / 429 / 503 avec leur code (dimension `error`).
 * Les autres erreurs (404 d'un fichier absent, 400) ne sont pas comptées.
 */
export function recordDeliveryFailure(event: H3Event, media: { id: string, projectId: string | null, deletedAt: Date | null }, error: unknown): void {
  const analytics = useAnalytics()
  if (!analytics || event.method === 'HEAD' || event.method === 'OPTIONS') return
  const failure = error as { statusCode?: number, data?: { code?: unknown } } | null
  const status = failure?.statusCode
  const space = mediaSpace(media.projectId)
  if (status === 404) {
    if (media.deletedAt) analytics.collector.add(space, media.id, { trashed: 1 })
    return
  }
  if (status !== 401 && status !== 403 && status !== 429 && status !== 503) return
  const code = typeof failure?.data?.code === 'string' ? failure.data.code : String(status)
  analytics.collector.add(space, media.id, { denied: 1 })
  analytics.collector.breakdown(space, 'error', code.slice(0, 64), 1, 0)
}

/** Un dérivé généré (à la demande ou pré-généré). */
export function recordGeneration(projectId: string | null): void {
  recordVariantGeneration()
  useAnalytics()?.collector.generation(mediaSpace(projectId))
}

/** Relit les réglages de l'administration (démarrage, après un changement ; sinon à chaque vidage). */
export async function refreshAnalyticsPreferences(preferences?: AnalyticsPreferences): Promise<void> {
  const analytics = useAnalytics()
  if (analytics) analytics.preferences = preferences ?? await readAnalyticsPreferences()
}

// ─── Vidage ─────────────────────────────────────────────────────────────────

export interface FlushStatus {
  at: number | null
  report: FlushReport | null
  overflow: number
}

const flushStatus: FlushStatus = { at: null, report: null, overflow: 0 }
let flushing: Promise<FlushReport | null> | null = null
let lastFailureWarning = 0
let lastOverflowWarning = 0

export function analyticsFlushStatus(): FlushStatus {
  return flushStatus
}

/** Écrit les compteurs du processus ; relit les réglages de l'administration. Un seul vidage à la fois. */
export function flushAnalytics(): Promise<FlushReport | null> {
  const analytics = useAnalytics()
  if (!analytics) return Promise.resolve(null)
  flushing ??= (async () => {
    try {
      const batches = analytics.collector.drain()
      const prisma = await usePrisma()
      analytics.preferences = await readAnalyticsPreferences().catch(() => analytics.preferences)
      await analytics.geoip.refresh()
      if (batches.length === 0) return null
      const report = await flushBatches(analytics.collector, batches, readDatabaseEnv().provider, {
        execute: statement => prisma.$executeRawUnsafe(statement.sql, ...statement.params),
      })
      flushStatus.at = Date.now()
      flushStatus.report = report
      const overflow = analytics.collector.takeOverflow()
      flushStatus.overflow += overflow
      const now = Date.now()
      if (overflow > 0 && now - lastOverflowWarning > 15 * 60_000) {
        lastOverflowWarning = now
        console.warn(`[surge-media] Statistiques : plus de 50 000 médias distincts servis en un quart d'heure, ${overflow} requête(s) comptée(s) dans les totaux de l'espace seulement.`)
      }
      if (report.error && now - lastFailureWarning > 15 * 60_000) {
        lastFailureWarning = now
        console.warn(`[surge-media] Statistiques : écriture des compteurs impossible${report.dropped ? ` (${report.dropped} lot(s) abandonné(s) après trois essais)` : ', nouvel essai au prochain vidage'}.`, report.error)
      }
      return report
    }
    finally {
      flushing = null
    }
  })()
  return flushing
}
