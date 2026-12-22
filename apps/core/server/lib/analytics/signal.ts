import { createHash, randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { apiSignalEventSchema, type ApiSignalEvent } from '#shared/schemas/api-stats'
import {
  SIGNAL_BATCHES_PER_MINUTE,
  SIGNAL_DEDUPE_MS,
  SIGNAL_EVENT_COUNTERS,
  SIGNAL_MAX_BODY_BYTES,
  SIGNAL_MAX_EVENTS,
  SIGNAL_MIN_SAMPLE_RATE,
} from '#shared/utils/analytics'
import { browserGuard, principalProjectScopes, resolvePrincipal } from '../access/principal'
import { apiProblem } from '../api/problem'
import { createTokenBucketLimiter } from '../api/rate-limit'
import { clientRateKey } from '../http/client-ip'
import { createLruCache } from '../cache/lru'
import { getProjectState } from '../projects/state'
import { type CounterIncrements, mediaSpace } from './collector'
import { useAnalytics } from './service'

/**
 * Signal des composants (architecture-analytics § 7, AN-3) : lots d'événements envoyés par `@surge-media/client` à
 * `POST /api/v1/projects/:projectId/events`, additionnés au collecteur comme la diffusion (aucune ligne d'événement).
 * Réponse 204 dans tous les cas (rien n'est révélé) ; 400 pour un corps illisible, 413 au-delà de 16 Kio.
 * L'adresse IP ne sert qu'en mémoire : seau de débit, et empreinte salée des doublons (sel renouvelé toutes les 24 h).
 */

/** Empreintes gardées au plus (doublons et temps lu). */
export const SIGNAL_DEDUPE_MAX = 100_000
/** Durée de vie du sel des empreintes. */
export const SIGNAL_SALT_TTL_MS = 24 * 3_600_000
/** Temps lu au plus par adresse et média, sans durée connue (§ 7.1 : borné par la durée du média). */
export const SIGNAL_WATCH_CAP_WITHOUT_DURATION = 1800

export interface SignalBody {
  /** Identifiant présenté dans le corps (`key` ou `token`). */
  credential: string | null
  sampleRate: number
  events: ApiSignalEvent[]
}

/**
 * Corps d'un lot ; null s'il est illisible (pas du JSON, pas d'objet, `events` absent). Les événements invalides sont
 * écartés un à un, au-delà de 100 ignorés ; un `sampleRate` hors bornes est ramené entre 0,01 et 1.
 */
export function parseSignalBody(text: string): SignalBody | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  }
  catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const record = data as Record<string, unknown>
  if (!Array.isArray(record.events)) return null
  const credential = [record.key, record.token].find((value): value is string => typeof value === 'string' && value.length > 0 && value.length <= 4096) ?? null
  const rate = typeof record.sampleRate === 'number' && Number.isFinite(record.sampleRate) ? record.sampleRate : 1
  const events: ApiSignalEvent[] = []
  for (const item of record.events.slice(0, SIGNAL_MAX_EVENTS)) {
    const parsed = apiSignalEventSchema.safeParse(item)
    if (parsed.success) events.push(parsed.data)
  }
  return { credential, sampleRate: Math.min(1, Math.max(SIGNAL_MIN_SAMPLE_RATE, rate)), events }
}

export interface SignalDeduper {
  /** Vrai la première fois en 30 min pour cette adresse, ce média et cet événement. */
  first: (ip: string, mediaId: string, type: string) => boolean
  /** Secondes lues acceptées : le total d'une séance (relancée à chaque envoi, close après 30 min sans envoi) reste ≤ `cap`. */
  watch: (ip: string, mediaId: string, seconds: number, cap: number) => number
}

/** Doublons écartés par empreinte salée `SHA-256(sel ‖ IP ‖ média ‖ événement)`, jamais écrite. */
export function createSignalDeduper(options: { max?: number, ttlMs?: number, saltTtlMs?: number, now?: () => number } = {}): SignalDeduper {
  const now = options.now ?? Date.now
  const saltTtl = options.saltTtlMs ?? SIGNAL_SALT_TTL_MS
  const cache = createLruCache<number>({ max: options.max ?? SIGNAL_DEDUPE_MAX, ttlMs: options.ttlMs ?? SIGNAL_DEDUPE_MS, now })
  let salt = randomBytes(32)
  let saltUntil = now() + saltTtl

  function fingerprint(ip: string, mediaId: string, type: string): string {
    if (now() >= saltUntil) {
      // Nouveau sel : les anciennes empreintes ne correspondraient plus à rien.
      salt = randomBytes(32)
      saltUntil = now() + saltTtl
      cache.clear()
    }
    return createHash('sha256').update(salt).update(`${ip}\u0000${mediaId}\u0000${type}`).digest('base64url')
  }

  return {
    first(ip, mediaId, type) {
      const key = fingerprint(ip, mediaId, type)
      if (cache.get(key) !== undefined) return false
      cache.set(key, 1)
      return true
    },
    watch(ip, mediaId, seconds, cap) {
      const key = fingerprint(ip, mediaId, 'watch')
      const used = cache.get(key) ?? 0
      const accepted = Math.max(0, Math.min(seconds, Math.floor(cap) - used))
      cache.set(key, used + accepted)
      return accepted
    },
  }
}

/** Ce que le signal doit savoir d'un média du projet. */
export interface SignalMedia {
  kind: string
  duration: number | null
}

/**
 * Compteurs d'un lot par média : médias inconnus ignorés, lectures et temps pour une vidéo ou un son seulement, doublons
 * écartés, temps lu borné par la durée, puis échantillonnage (× 1 / sampleRate, arrondi). Fonction testée.
 */
export function tallySignal(
  events: readonly ApiSignalEvent[],
  media: ReadonlyMap<string, SignalMedia>,
  deduper: SignalDeduper,
  ip: string,
  sampleRate: number,
): Map<string, CounterIncrements> {
  const raw = new Map<string, CounterIncrements>()
  for (const event of events) {
    const item = media.get(event.mediaId)
    if (!item) continue
    if (event.type !== 'view' && item.kind !== 'VIDEO' && item.kind !== 'AUDIO') continue
    let amount: number
    if (event.type === 'watch') {
      if (!event.seconds) continue
      const cap = item.duration && item.duration > 0 ? Math.ceil(item.duration) : SIGNAL_WATCH_CAP_WITHOUT_DURATION
      amount = deduper.watch(ip, event.mediaId, event.seconds, cap)
    }
    else {
      amount = deduper.first(ip, event.mediaId, event.type) ? 1 : 0
    }
    if (!amount) continue
    const counter = SIGNAL_EVENT_COUNTERS[event.type]
    let increments = raw.get(event.mediaId)
    if (!increments) {
      increments = {}
      raw.set(event.mediaId, increments)
    }
    increments[counter] = (increments[counter] ?? 0) + amount
  }
  if (sampleRate < 1) {
    for (const increments of raw.values()) {
      for (const counter in increments) {
        const key = counter as keyof CounterIncrements
        increments[key] = Math.round(increments[key]! / sampleRate)
      }
    }
  }
  return raw
}

// ─── Route ──────────────────────────────────────────────────────────────────

/** Signal accepté par l'installation (statistiques comptées, réglage de l'administration) ; le projet décide ensuite. */
export function signalAccepted(): boolean {
  return useAnalytics()?.preferences.componentSignal ?? false
}

const limiter = createTokenBucketLimiter()
let deduper: SignalDeduper | undefined

/** Médias lus pour le signal (projet, type, durée), 10 min ; null = absent, à la corbeille (1 min). */
const mediaCache = createLruCache<(SignalMedia & { projectId: string | null }) | null>({ max: 20_000, ttlMs: 600_000 })

/** Médias du projet parmi `ids`, en une requête pour ceux que le cache ne connaît pas. */
async function projectMedia(projectId: string, ids: readonly string[]): Promise<Map<string, SignalMedia>> {
  const missing = ids.filter(id => mediaCache.get(id) === undefined)
  if (missing.length) {
    const prisma = await usePrisma()
    const rows = await prisma.media.findMany({
      where: { id: { in: missing }, deletedAt: null },
      select: { id: true, projectId: true, kind: true, duration: true },
    })
    const found = new Map(rows.map(row => [row.id, row]))
    for (const id of missing) {
      const row = found.get(id)
      mediaCache.set(id, row ? { projectId: row.projectId, kind: row.kind, duration: row.duration } : null, row ? undefined : 60_000)
    }
  }
  const media = new Map<string, SignalMedia>()
  for (const id of ids) {
    const item = mediaCache.get(id)
    if (item && item.projectId === projectId) media.set(id, { kind: item.kind, duration: item.duration })
  }
  return media
}

function bearer(header: string | undefined): string | null {
  return header ? /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1] ?? null : null
}

/**
 * Reçoit un lot du signal (`POST /api/v1/projects/:projectId/events`). Corps illisible : 400 ; trop volumineux : 413 ;
 * tout autre refus (statistiques coupées, signal refusé, origine absente ou non autorisée, identifiant invalide, secret
 * ou d'un autre projet, projet archivé, débit dépassé) : lot ignoré sans le dire.
 */
export async function receiveSignal(event: H3Event, projectId: string): Promise<void> {
  const declared = Number(getRequestHeader(event, 'content-length'))
  if (declared > SIGNAL_MAX_BODY_BYTES) throw apiProblem('BODY_TOO_LARGE', `The body exceeds ${SIGNAL_MAX_BODY_BYTES} bytes.`)
  const raw = await readRawBody(event, false)
  if (raw && raw.length > SIGNAL_MAX_BODY_BYTES) throw apiProblem('BODY_TOO_LARGE', `The body exceeds ${SIGNAL_MAX_BODY_BYTES} bytes.`)
  const body = parseSignalBody(raw ? raw.toString('utf8') : '')
  if (!body) throw apiProblem('INVALID_REQUEST', 'The body must be JSON: {"key":"sm_pk_…","events":[…]}.')

  const analytics = useAnalytics()
  if (!analytics?.preferences.componentSignal || body.events.length === 0) return
  if (!getRequestHeader(event, 'origin')) return
  const value = body.credential ?? bearer(getRequestHeader(event, 'authorization'))
  if (!value) return
  const resolution = await resolvePrincipal(value)
  if (!resolution.ok) return
  const { principal } = resolution
  if (principal.type !== 'publishable' && principal.type !== 'delegated') return
  event.context.apiCaller = principal

  const project = await getProjectState(projectId)
  if (!project || project.archived || !project.componentSignal) return
  if ((await principalProjectScopes(principal, project)).length === 0) return
  event.context.apiProjectId = project.id
  if (await browserGuard(event, principal)) return

  const ip = getRequestIP(event) ?? 'unknown'
  if (!limiter.take(`ev:${principal.credential.id}:${clientRateKey(event)}`, SIGNAL_BATCHES_PER_MINUTE).allowed) return

  const media = await projectMedia(project.id, [...new Set(body.events.map(item => item.mediaId))])
  deduper ??= createSignalDeduper()
  const space = mediaSpace(project.id)
  for (const [mediaId, increments] of tallySignal(body.events, media, deduper, ip, body.sampleRate)) {
    analytics.collector.add(space, mediaId, increments)
  }
}
