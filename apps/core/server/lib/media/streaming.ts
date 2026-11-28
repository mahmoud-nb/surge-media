import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { HLS_AUDIO_NAME } from '#shared/utils/video-processing'
import type { MediaStream } from '../../generated/prisma/client'
import { HLS_PLAYLIST_TYPE, parseStreamVariants, type StreamVariant } from '../video-processing/hls'
import { alignedExpiry, keyId } from './signing'

/**
 * Diffusion du streaming adaptatif HLS (phase D4-2, .claude/architecture-streaming.md § 8 à § 9, DD43 à DD46) :
 * règles pures, testées (tests/streaming-delivery.test.ts).
 *
 *   /m/<id>/v<n>/hls/master.m3u8                         liste principale, **générée à la demande** (droit `file`)
 *   /m/<id>/hls/<paquet>/<nom>.m3u8 | <nom>.mp4          fichiers du paquet, média public
 *   /m/<id>/hls/<paquet>/<jeton>/<nom>.m3u8 | <nom>.mp4  les mêmes, avec un jeton d'accès dans le chemin
 *
 * Les fichiers du paquet sont hors de la version (un changement d'affiche ne coupe pas une lecture) et leurs
 * listes n'ont que des adresses relatives : le jeton placé dans le chemin par la liste principale est repris
 * par chaque segment, sans réécrire les listes par spectateur ni dépendre de `EXT-X-DEFINE:QUERYPARAM`.
 *
 * **Jeton** : `s.<échéance>.<kid>.<sig>` (lien ordinaire, identifiant d'API) ou `a.<échéance>.<kid>.<sig>` (lien
 * « admin » : corbeille, retenue). `sig` = HMAC-SHA256 du secret des médias sur
 * `v2:<média>:hls:<paquet>:<droit>:<échéance>` : « hls » à la place de la version (toujours des chiffres dans
 * les signatures de signing.ts), aucune signature existante ne peut donc valoir comme jeton, ni l'inverse. Vérifié
 * à chaque requête, sans accès à la base ; il couvre tout le paquet jusqu'à son échéance (pas une protection
 * contre la copie).
 */

/** Segment des chemins du streaming (à la place de `v<n>` pour les fichiers du paquet ; réservé aux préréglages). */
export const STREAM_SEGMENT = 'hls'
/** Nom de la liste principale. */
export const MASTER_PLAYLIST = 'master.m3u8'
/** Prolongation du jeton au-delà de la durée de la vidéo (s), plafond de la prolongation, tranche d'alignement. */
export const STREAM_TOKEN_MARGIN = 900
export const STREAM_TOKEN_MAX_EXTENSION = 86_400
export const STREAM_TOKEN_BUCKET = 900
/** Cache de la liste principale (s) : son contenu peut changer sous la même URL (paquet produit après coup). */
export const MASTER_MAX_AGE = 60

export type StreamTokenScope = 'file' | 'admin'

/** Fichier d'un paquet demandé à /m/. `token` : jeton brut du chemin, null sans jeton. */
export interface StreamFileTarget {
  id: string
  streamId: string
  token: string | null
  /** `1080p`… ou `audio` (HLS_FILE_NAME). */
  name: string
  extension: 'm3u8' | 'mp4'
}

const ID = /^[a-z0-9]{8,64}$/i
const FILE = /^(\d{3,4}p|audio)\.(m3u8|mp4)$/
const TOKEN = /^([sa])\.(\d{1,12})\.([\w-]{8})\.([\w-]{43})$/

/**
 * Fichier d'un paquet désigné par les segments d'un chemin /m/ (`<id>/hls/<paquet>/[<jeton>/]<nom>.<ext>`), ou
 * null (404). Un jeton mal formé est refusé dès ici : rien d'autre ne va jusqu'à la base.
 */
export function parseStreamFile(segments: readonly string[]): StreamFileTarget | null {
  if ((segments.length !== 4 && segments.length !== 5) || segments[1] !== STREAM_SEGMENT) return null
  const [id, , streamId] = segments as [string, string, string]
  if (!ID.test(id) || !ID.test(streamId)) return null
  const token = segments.length === 5 ? segments[3]! : null
  if (token !== null && !TOKEN.test(token)) return null
  const file = FILE.exec(segments.at(-1)!)
  if (!file) return null
  return { id, streamId, token, name: file[1]!, extension: file[2] as 'm3u8' | 'mp4' }
}

// ─── Jetons ──────────────────────────────────────────────────────────────────

function tokenSignature(secret: string, mediaId: string, streamId: string, scope: StreamTokenScope, expires: number): string {
  return createHmac('sha256', secret).update(`v2:${mediaId}:hls:${streamId}:${scope}:${expires}`).digest('base64url')
}

/** Jeton d'accès aux fichiers d'un paquet, jusqu'à `expires` (secondes Unix). */
export function buildStreamToken(secret: string, mediaId: string, streamId: string, scope: StreamTokenScope, expires: number): string {
  return `${scope === 'admin' ? 'a' : 's'}.${expires}.${keyId(secret)}.${tokenSignature(secret, mediaId, streamId, scope, expires)}`
}

export type StreamTokenCheck
  = | { status: 'valid', scope: StreamTokenScope, expires: number }
    | { status: 'invalid' | 'expired' }

/** Vérifie un jeton avec les secrets acceptés (le courant en premier, puis l'ancien pendant une rotation). */
export function checkStreamToken(secrets: readonly string[], mediaId: string, streamId: string, token: string, nowSeconds: number): StreamTokenCheck {
  const match = TOKEN.exec(token)
  if (!match) return { status: 'invalid' }
  const scope: StreamTokenScope = match[1] === 'a' ? 'admin' : 'file'
  const expires = Number(match[2])
  const secret = secrets.find(candidate => keyId(candidate) === match[3])
  if (!secret || !Number.isSafeInteger(expires)) return { status: 'invalid' }
  const expected = Buffer.from(tokenSignature(secret, mediaId, streamId, scope, expires))
  const received = Buffer.from(match[4]!)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { status: 'invalid' }
  if (expires <= nowSeconds) return { status: 'expired' }
  return { status: 'valid', scope, expires }
}

/**
 * Échéance du jeton inséré par la liste principale (DD45) : au moins celle du lien qui l'a ouverte, prolongée si
 * besoin pour couvrir la lecture (maintenant + durée de la vidéo + 15 min, prolongation de 24 h au plus), alignée
 * par tranches de 15 min (les spectateurs d'une même tranche ont les mêmes adresses). `linkExpires` null
 * (identifiant d'API) : la prolongation seule.
 */
export function streamTokenExpiry(nowSeconds: number, duration: number, linkExpires: number | null): number {
  const known = Number.isFinite(duration) && duration > 0 ? duration : 0
  const extension = Math.min(Math.ceil(known) + STREAM_TOKEN_MARGIN, STREAM_TOKEN_MAX_EXTENSION)
  const covering = alignedExpiry(nowSeconds, extension, STREAM_TOKEN_BUCKET)
  return linkExpires === null ? covering : Math.max(linkExpires, covering)
}

// ─── Liste principale ────────────────────────────────────────────────────────

/** Paquet lu pour la diffusion (ligne `MediaStream`, définitions analysées). */
export interface DeliveryStream {
  id: string
  duration: number
  variants: StreamVariant[]
}

export function deliveryStream(row: Pick<MediaStream, 'id' | 'duration' | 'variants'>): DeliveryStream {
  return { id: row.id, duration: row.duration, variants: parseStreamVariants(row.variants) }
}

/** Paquet HLS d'un média en cache, ou null. */
export function findHlsStream(media: { streams: readonly Pick<MediaStream, 'id' | 'protocol' | 'duration' | 'variants'>[] }, streamId?: string): DeliveryStream | null {
  const row = media.streams.find(stream => stream.protocol === 'hls' && (streamId === undefined || stream.id === streamId))
  return row ? deliveryStream(row) : null
}

/** Préfixe relatif des fichiers du paquet depuis `/m/<id>/v<n>/hls/master.m3u8` : `../../hls/<paquet>/[<jeton>/]`. */
export function streamBase(streamId: string, token: string | null): string {
  return `../../${STREAM_SEGMENT}/${streamId}/${token ? `${token}/` : ''}`
}

function shortSide(variant: StreamVariant): number {
  return Math.min(variant.width ?? 0, variant.height ?? 0)
}

/**
 * Ordre des définitions dans la liste principale : la plus proche de 720p d'abord (Safari démarre sur la
 * première ; Chrome choisit seul), puis les autres de la plus haute à la plus basse.
 */
export function masterOrder(videos: readonly StreamVariant[]): StreamVariant[] {
  if (videos.length === 0) return []
  const byHeight = [...videos].sort((a, b) => shortSide(b) - shortSide(a))
  const first = byHeight.reduce((best, variant) => (Math.abs(shortSide(variant) - 720) < Math.abs(shortSide(best) - 720) ? variant : best))
  return [first, ...byHeight.filter(variant => variant !== first)]
}

/**
 * Liste principale d'un paquet (DD43) : son en groupe `aud` (stéréo), puis une variante par définition, débits =
 * vidéo + son (pointe et moyenne), codecs, dimensions, cadence. Adresses relatives (`base`) : même origine que la
 * liste principale, quelle que soit l'adresse publique (CDN, mandataire).
 */
export function hlsMasterPlaylist(stream: DeliveryStream, base: string): string {
  const audio = stream.variants.find(variant => variant.type === 'audio' && variant.name === HLS_AUDIO_NAME) ?? null
  const videos = masterOrder(stream.variants.filter(variant => variant.type === 'video' && variant.width && variant.height))
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS']
  if (audio) lines.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="${base}${audio.name}.m3u8"`)
  for (const video of videos) {
    const attributes = [
      `BANDWIDTH=${video.bandwidth + (audio?.bandwidth ?? 0)}`,
      `AVERAGE-BANDWIDTH=${video.averageBandwidth + (audio?.averageBandwidth ?? 0)}`,
      `RESOLUTION=${video.width}x${video.height}`,
      ...(video.frameRate ? [`FRAME-RATE=${video.frameRate.toFixed(3)}`] : []),
      `CODECS="${[video.codecs, ...(audio ? [audio.codecs] : [])].join(',')}"`,
      ...(audio ? ['AUDIO="aud"'] : []),
    ]
    lines.push(`#EXT-X-STREAM-INF:${attributes.join(',')}`, `${base}${video.name}.m3u8`)
  }
  lines.push('')
  return lines.join('\n')
}

/** ETag d'une liste principale générée : empreinte de son contenu (le jeton compris). */
export function masterEtag(body: string): string {
  return createHash('sha256').update(body).digest('base64url').slice(0, 27)
}

// ─── Fichiers du paquet ──────────────────────────────────────────────────────

/** Fichier du paquet à servir : clé de stockage, type, taille si connue, ETag. */
export interface StreamDeliverable {
  key: string
  mimeType: string
  size: number | null
  etag: string
}

/** Fichier `<nom>.<ext>` d'un paquet, ou null s'il n'en fait pas partie. Type MIME fixé ici, jamais deviné. */
export function streamDeliverable(stream: DeliveryStream, name: string, extension: 'm3u8' | 'mp4'): StreamDeliverable | null {
  const variant = stream.variants.find(candidate => candidate.name === name)
  if (!variant) return null
  if (extension === 'm3u8') {
    return { key: variant.playlistKey, mimeType: HLS_PLAYLIST_TYPE, size: variant.playlistSize, etag: `${stream.id}-${variant.name}-m3u8` }
  }
  return { key: variant.fileKey, mimeType: variant.type === 'audio' ? 'audio/mp4' : 'video/mp4', size: variant.size, etag: variant.checksum.slice(0, 32) }
}

/**
 * Cache HTTP du streaming (DD46). Liste principale : publique 60 s (revalidée par l'ETag), privée au plus 60 s
 * et jamais au-delà du lien ; identifiant d'API : revalidée. Fichiers du paquet : publics immuables (identifiant
 * de paquet unique), avec jeton au plus 1 h et jamais au-delà du jeton, identifiant d'API revalidé.
 */
export function streamCacheControl(
  kind: 'master' | 'file',
  access: { mode: 'public' } | { mode: 'signed', expires: number } | { mode: 'credential' },
  nowSeconds: number,
): string {
  if (access.mode === 'credential') return 'private, no-cache'
  if (access.mode === 'public') return kind === 'master' ? `public, max-age=${MASTER_MAX_AGE}` : 'public, max-age=31536000, immutable'
  const remaining = Math.max(0, access.expires - nowSeconds)
  return `private, max-age=${Math.min(remaining, kind === 'master' ? MASTER_MAX_AGE : 3600)}`
}
