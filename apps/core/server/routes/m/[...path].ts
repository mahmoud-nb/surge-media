import type { H3Event } from 'h3'
import { freeTransformAllowed } from '#shared/utils/transforms'
import { PROCESSING_RETRY_AFTER } from '#shared/utils/video-processing'
import type { Media } from '../../generated/prisma/client'
import { formatOfMime } from '../../lib/analytics/classify'
import { recordDeliveryFailure, recordOldVersion, trackDelivery, type DeliveryInfo, type DeliveryTracker } from '../../lib/analytics/service'
import { createTokenBucketLimiter } from '../../lib/api/rate-limit'
import { clientRateKey } from '../../lib/http/client-ip'
import { closeWhenShort, closeWithResponse, countSentBytes, responseReady } from '../../lib/http/stream'
import { findDeliveryMedia, reloadDeliveryMedia, type DeliveryMedia } from '../../lib/media/cache'
import {
  authorizeDelivery,
  authorizeStreamDelivery,
  cacheControl,
  contentDisposition,
  currentTargetPath,
  deliveryCsp,
  deliveryReloadNeeded,
  generationRateLimited,
  holdApplies,
  originalDisposition,
  parseDeliveryPath,
  transformGrant,
  type DeliveryAccess,
} from '../../lib/media/delivery'
import type { DeliveryTarget, DerivedTarget } from '../../lib/media/delivery-path'
import { mediaError } from '../../lib/media/errors'
import { BUSY_RETRY_AFTER } from '../../lib/media/processing'
import { resolveRange } from '../../lib/media/range'
import { renditionFilename, resolveRenditionDeliverable } from '../../lib/media/renditions'
import { currentSigningSecret } from '../../lib/media/signing'
import {
  buildStreamToken,
  findHlsStream,
  hlsMasterPlaylist,
  MASTER_PLAYLIST,
  masterEtag,
  masterSubtitles,
  streamBase,
  streamCacheControl,
  streamDeliverable,
  type StreamFileTarget,
  streamTokenExpiry,
  SUBTITLES_PREFIX,
  subtitlePlaylist,
} from '../../lib/media/streaming'
import { useTransformSettings } from '../../lib/media/transform-settings'
import { listTextTracks, resolveTrackDeliverable } from '../../lib/media/tracks'
import { resolveDeliverable, type DeliverableObject, type DerivedRequest } from '../../lib/media/variants'
import { reportStorageProblem } from '../../lib/media/storage-problems'
import { StorageFileMissing, useMediaStorage } from '../../lib/storage'
import type { ByteRange } from '../../lib/storage/types'
import { resolvePreset, spaceTransformPolicy } from '../../lib/transforms/service'
import { HLS_PLAYLIST_TYPE } from '../../lib/video-processing/hls'
import { useVideoProcessingSettings } from '../../lib/video-processing/settings'
import { log, withoutStack } from '../../lib/log'

/** Débit de nouvelles générations libres non signées, par IP (IPv6 : par réseau /64 ; architecture phase C § 6). */
const generations = createTokenBucketLimiter()

/**
 * GET|HEAD /m/<id>/v<version>/[<préréglage>|<paramètres>/]<nom> — diffusion d'un média ;
 * /m/<id>/v<version>/tracks/<piste>.vtt — piste de texte d'une vidéo (phase D2, droit signé `track:<piste>`) ;
 * /m/<id>/v<version>/renditions/h264.mp4|av1.webm — rendu d'une vidéo (phase D3, droit signé de l'original) ;
 * /m/<id>/v<version>/hls/master.m3u8 — liste principale du streaming adaptatif (phase D4), **générée à la
 * demande**, droit signé de l'original ; elle insère un jeton dans le chemin des fichiers du paquet ;
 * /m/<id>/hls/<paquet>/[<jeton>/]<nom>.m3u8|.mp4 — fichier d'un paquet de streaming, hors version : jeton du
 * chemin, média public ou identifiant d'API (lib/media/streaming.ts).
 *
 * Original, préréglage (intégré `preview`/`full`, du projet ou global) ou transformation libre
 * (`w_800,h_600,q_75`), format de sortie donné par l'extension (phase C). Une transformation non
 * canonique est redirigée (301) vers sa forme canonique ; invalide → 400 INVALID_TRANSFORM ;
 * refusée par la politique de l'espace → 403 TRANSFORM_NOT_ALLOWED. Dérivés générés une fois puis
 * conservés ; nouveaux dérivés libres soumis au quota par version et au débit par IP (429
 * TRANSFORM_QUOTA). Préréglage global ou de projet : cache limité (modifiable), revalidé par l'ETag.
 *
 * Public : mis en cache sans limite (l'URL change à chaque remplacement). Privé : lien signé
 * (?exp=&kid=&sig=) ou identifiant d'API (`Authorization: Bearer`), jamais par cookie (seule exception : en
 * mode démo, un média envoyé par un visiteur exige en plus une session de la démo). Le chemin
 * physique n'est jamais exposé ; le type MIME vient de la base (nosniff). Requêtes partielles
 * (`Range`, une plage) : 206 / 416. Métadonnées lues via le cache de diffusion (60 s), relues pour une
 * version plus récente, un rendu, un paquet de streaming ou une affiche de vidéo inconnus du cache. Fichier
 * ouvert seulement une fois la connexion de la réponse attribuée (connexions persistantes, `responseReady`),
 * fermé si le client interrompt la réponse (`closeWithResponse`). Fichier absent du stockage : 404 jamais mis en
 * cache, journalisé (`unreadable`) ; fichier tronqué ou lecture interrompue : connexion coupée.
 *
 * Ancienne version : 302 vers l'URL courante (un rendu : vers le rendu de la version courante s'il
 * existe, sinon vers l'original). Rendu ou paquet absent : 404. Original, rendus et streaming d'une vidéo dont
 * la piste de métadonnées n'est pas encore retirée : 503 PROCESSING_PENDING (`Retry-After: 30`), sauf lien
 * « admin ». Original d'un format converti (MKV, AVI…) : `Content-Disposition: attachment`.
 * OPTIONS : preflight CORS (lecture avec en-tête Authorization ou Range depuis un script).
 */
export default defineEventHandler(async (event) => {
  if (event.method === 'OPTIONS') {
    setResponseHeaders(event, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD',
      'Access-Control-Allow-Headers': 'Authorization, Range, If-None-Match, If-Range',
      'Access-Control-Max-Age': '7200',
    })
    setResponseStatus(event, 204)
    return null
  }
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    setResponseHeader(event, 'Allow', 'GET, HEAD, OPTIONS')
    throw createError({ statusCode: 405, statusMessage: 'Method Not Allowed' })
  }

  const settings = useTransformSettings()
  const parsed = parseDeliveryPath(getRouterParam(event, 'path') ?? '', settings)
  if (!parsed) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (parsed.type === 'invalid') throw mediaError(400, 'INVALID_TRANSFORM', { detail: parsed.message })
  if (parsed.type === 'redirect') {
    // Forme canonique : un résultat = une URL = un fichier en cache. La signature éventuelle
    // (chaîne de requête) couvre la transformation canonique : elle est conservée.
    const { search } = getRequestURL(event)
    setResponseHeaders(event, { 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' })
    return sendRedirect(event, `/m/${parsed.path}${search}`, 301)
  }
  if (parsed.type === 'stream') return serveStreamFile(event, parsed.target)
  const target = parsed.target

  let media = await findDeliveryMedia(target.id)
  // Version plus récente que le cache, rendu, paquet de streaming ou affiche de vidéo qu'il ne connaît pas :
  // écrits depuis par un processus de travail ou une autre instance (invalidation locale) ; relus avant de décider.
  if (media && deliveryReloadNeeded(target, media)) media = await reloadDeliveryMedia(target.id)
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  try {
    return await deliverMedia(event, media, target, settings)
  }
  catch (error) {
    // Statistiques : média de la corbeille demandé, refus d'un média connu (architecture-analytics § 6.2).
    recordDeliveryFailure(event, media, error)
    throw error
  }
})

/** Diffusion d'un média connu : version, accès, retenue, puis la liste principale HLS ou le fichier. */
async function deliverMedia(event: H3Event, media: DeliveryMedia, target: DeliveryTarget, settings: ReturnType<typeof useTransformSettings>) {
  const visitorContent = await demoVisitorGuard(event, media)

  // Ancienne version (fichier remplacé, réécrit par le traitement, affiche changée) : redirection vers
  // l'URL courante, sans mise en cache ; CORS permis, sans quoi un `<video crossorigin>` ou un fetch()
  // d'un autre site ne suivrait pas la redirection. Un média dans la corbeille n'est jamais redirigé
  // (son existence n'est pas révélée).
  if (target.version !== media.version) {
    if (media.deletedAt) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    setResponseHeaders(event, { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' })
    if (event.method === 'GET') recordOldVersion(media)
    return sendRedirect(event, currentTargetPath(media, target), 302)
  }

  const access = await authorizeDelivery(event, media, target)

  // Retrait d'une piste de métadonnées (positions GPS…) en attente : l'original, ses rendus et son streaming ne
  // sont servis qu'aux liens « admin ». Après le contrôle d'accès (un média privé reste 403, rien n'est
  // révélé) ; jamais mis en cache, lisible par un script (Retry-After exposé).
  if (holdApplies(target, media, access, useVideoProcessingSettings().mode)) throw processingPending(event)

  if (target.kind === 'stream-master') return sendMasterPlaylist(event, media, access, visitorContent, masterSubtitles(await listTextTracks(media.id)))

  const { object, mutable } = await deliverable(media, target, access, () => {
    if (!generationRateLimited(access) || settings.rateLimit === 0) return
    const result = generations.take(`gen:${clientRateKey(event)}`, settings.rateLimit)
    if (!result.allowed) {
      throw mediaError(429, 'TRANSFORM_QUOTA', {
        retryAfter: result.retryAfter,
        detail: `Too many new transformations from this address (${settings.rateLimit} per minute): use existing sizes, a preset or a signed URL.`,
      })
    }
  }).catch((error: unknown) => {
    // Original (ou affiche) d'un nouveau dérivé absent du stockage.
    if (error instanceof StorageFileMissing) throw unreadable(event, error)
    // File des traitements pleine, ou débit atteint : réessayer plus tard.
    const data = (error as { data?: { code?: string, retryAfter?: number } } | null)?.data
    if (data?.code === 'SERVER_BUSY') setResponseHeader(event, 'Retry-After', BUSY_RETRY_AFTER)
    else if (data?.retryAfter) setResponseHeader(event, 'Retry-After', data.retryAfter)
    throw error
  })
  const etag = `"${object.etag}"`
  setDeliveryHeaders(event, {
    mimeType: object.mimeType,
    etag,
    cacheControl: cacheControl(access, mutable ? settings.presetMaxAge : undefined),
    disposition: dispositionHeader(media, target),
    access,
    visitorContent,
  })
  const tracker = trackDelivery(event, isAdminPreview(access), deliveryInfo(media, target, object.mimeType))
  return sendStorageObject(event, object.key, object.size, etag, tracker)
}

/** Lien signé « admin » : aperçu de l'administration, jamais compté dans les statistiques. */
function isAdminPreview(access: DeliveryAccess): boolean {
  return access.mode === 'signed' && access.scope === 'admin'
}

/**
 * Statistiques (architecture-analytics § 4.1) : fichier servi pour les répartitions ; pistes de texte en octets
 * seulement ; bande passante évitée pour les dérivés d'une image et les rendus vidéo (pas ceux d'une affiche).
 */
function deliveryInfo(media: DeliveryMedia, target: Exclude<DeliveryTarget, { kind: 'stream-master' }>, mimeType: string): DeliveryInfo {
  const base = { media, format: formatOfMime(mimeType) }
  const image = media.kind === 'IMAGE'
  switch (target.kind) {
    case 'original': return { ...base, target: 'original', counted: true, saving: false }
    case 'track': return { ...base, target: 'track', counted: false, saving: false }
    case 'rendition': return { ...base, target: 'rendition', counted: true, saving: true }
    case 'preset': return { ...base, target: image ? 'preset' : 'poster', preset: target.preset, counted: true, saving: image }
    case 'transform': return { ...base, target: image ? 'transform' : 'poster', counted: true, saving: image }
  }
}

/**
 * Mode démo : un média envoyé par un visiteur n'est servi qu'à une session de la démo, jamais à un lien partagé
 * ou intégré ailleurs (la démo ne doit pas servir d'hébergement gratuit) ; sinon 404, comme un média inconnu
 * (architecture démo, § 7). Le contenu de référence est servi comme partout ailleurs. Renvoie true pour un
 * contenu de visiteur (réponse propre à la session). Même règle que les listes de l'API v1 (server/utils/demo.ts).
 */
async function demoVisitorGuard(event: H3Event, media: Media): Promise<boolean> {
  const visitorContent = await isDemoVisitorMedia(media.createdAt)
  if (visitorContent && await demoHidesVisitorMedia(event)) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  return visitorContent
}

/** Diffusion retenue (§ 32.4) : 503 PROCESSING_PENDING, jamais mis en cache, `Retry-After` lisible par un script. */
function processingPending(event: H3Event) {
  setResponseHeaders(event, {
    'Retry-After': PROCESSING_RETRY_AFTER,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Retry-After',
  })
  return mediaError(503, 'PROCESSING_PENDING', {
    retryAfter: PROCESSING_RETRY_AFTER,
    detail: 'This video is being processed (device metadata track removal): retry later.',
  })
}

interface DeliveryHeaders {
  mimeType: string
  /** ETag entre guillemets. */
  etag: string
  cacheControl: string
  disposition: string
  access: DeliveryAccess
  visitorContent: boolean
}

/** En-têtes communs de toute réponse de /m/ : type venu de la base, CORS, CSP, cache, indexation. */
function setDeliveryHeaders(event: H3Event, headers: DeliveryHeaders): void {
  setResponseHeaders(event, {
    'Content-Type': headers.mimeType,
    'ETag': headers.etag,
    'Cache-Control': headers.cacheControl,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': deliveryCsp(headers.mimeType),
    'Cross-Origin-Resource-Policy': 'cross-origin',
    // Lecture par fetch() ou <canvas> depuis n'importe quel site : l'URL (publique ou signée) ou
    // l'identifiant présenté est la preuve d'accès (jamais de cookie).
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
    'Content-Disposition': headers.disposition,
  })
  if (headers.access.mode === 'credential') setResponseHeader(event, 'Vary', 'Authorization')
  if (headers.visitorContent) {
    // Réponse propre à la session : jamais en cache partagé, jamais intégrée par un autre site.
    setResponseHeaders(event, { 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' })
    appendResponseHeader(event, 'Vary', 'Cookie')
  }
  if (headers.access.mode !== 'public') setResponseHeader(event, 'X-Robots-Tag', 'noindex')
}

/** Fichier du stockage après les en-têtes : 304 (ETag), plage (206 / 416, ignorée si If-Range désigne un autre fichier), HEAD, corps. */
async function sendStorageObject(event: H3Event, key: string, size: number, etag: string, tracker: DeliveryTracker | null) {
  if (getRequestHeader(event, 'if-none-match') === etag) {
    setResponseStatus(event, 304)
    tracker?.notModified()
    return null
  }

  const ifRange = getRequestHeader(event, 'if-range')
  const range = event.method === 'GET' && (!ifRange || ifRange === etag)
    ? resolveRange(getRequestHeader(event, 'range'), size)
    : { type: 'full' as const }

  if (range.type === 'unsatisfiable') {
    setResponseHeader(event, 'Content-Range', `bytes */${size}`)
    setResponseStatus(event, 416)
    event.node.res.end()
    return
  }

  if (range.type === 'partial') {
    setResponseStatus(event, 206)
    setResponseHeaders(event, {
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Length': range.end - range.start + 1,
    })
    return sendStoredFile(event, key, { start: range.start, end: range.end }, tracker, range.end - range.start + 1)
  }

  setResponseHeader(event, 'Content-Length', size)
  if (event.method === 'HEAD') {
    // Même réponse qu'un GET : 404 si le fichier manque.
    if (!await (await useMediaStorage()).stat(key)) throw unreadable(event, new StorageFileMissing(key))
    // En-têtes seuls, statut 200 (renvoyer null produirait un 204).
    event.node.res.end()
    return
  }
  return sendStoredFile(event, key, undefined, tracker, size)
}

/**
 * Envoie un fichier du stockage (ou une plage) : connexion de la réponse attendue d'abord (`responseReady` :
 * sans elle, `sendStream` n'enverrait rien sur une connexion persistante encore occupée), fichier ouvert
 * ensuite, puis fermé si le client interrompt la réponse (`closeWithResponse`). Client parti pendant
 * l'attente : rien n'est ouvert. Statistiques : octets réellement transmis comptés sur le flux (une plage ouverte
 * d'une vidéo est souvent interrompue par le navigateur : le `Content-Length` annoncé gonflerait le total).
 * Lecture interrompue après le début de l'envoi : connexion coupée, h3 laisserait sinon la réponse en suspens.
 */
async function sendStoredFile(event: H3Event, key: string, range: ByteRange | undefined, tracker: DeliveryTracker | null, length: number) {
  const { req, res } = event.node
  if (!await responseReady(req, res)) return
  try {
    const storage = await useMediaStorage()
    const stream = closeWithResponse(res, await storage.getStream(key, range))
    // Demande comptée une fois le fichier ouvert : un fichier absent n'est pas une diffusion.
    tracker?.begin(range?.start ?? 0)
    if (tracker) countSentBytes(res, stream, length, tracker.sent)
    closeWhenShort(res, stream, length, received => reportStorageProblem(key, storageKey => log.error('delivery.file.truncated', { storageKey, received, expected: length })))
    return await sendStream(event, stream)
  }
  catch (error) {
    // Client parti : la lecture interrompue est la conséquence de `closeWithResponse`, pas une panne du stockage.
    if (res.destroyed) return
    if (!res.headersSent) throw unreadable(event, error)
    res.destroy()
    reportStorageProblem(key, storageKey => log.error('delivery.file.interrupted', { storageKey }, withoutStack(error)))
  }
}

/** En-têtes qui décrivent le fichier : retirés d'une réponse d'erreur (sinon taille fausse, erreur en cache un an). */
const FILE_HEADERS = ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Content-Disposition', 'Content-Security-Policy']

/**
 * Fichier que le stockage ne donne pas : en-têtes du fichier retirés, jamais mis en cache. Absent : 404, journalisé
 * pour l'exploitant (la base le connaît) ; toute autre erreur (stockage injoignable, droits) est rendue telle quelle.
 */
function unreadable(event: H3Event, error: unknown): unknown {
  for (const name of FILE_HEADERS) removeResponseHeader(event, name)
  setResponseHeaders(event, { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' })
  if (!(error instanceof StorageFileMissing)) return error
  reportStorageProblem(error.key, storageKey => log.error('delivery.file.missing', { storageKey }))
  return createError({ statusCode: 404, statusMessage: 'Not Found' })
}

// ─── Streaming adaptatif (phase D4) ──────────────────────────────────────────

/**
 * Liste principale (DD43) : générée depuis le paquet en cache. Média public : adresses des fichiers sans jeton
 * (mises en cache partout) ; lien signé ou identifiant d'API : jeton dans le chemin, échéance prolongée pour
 * couvrir la lecture (DD45), droit « admin » repris d'un lien « admin ». Paquet absent (pas encore produit, ou
 * vidéo sans streaming) : 404, jamais mis en cache.
 */
function sendMasterPlaylist(event: H3Event, media: DeliveryMedia, access: DeliveryAccess, visitorContent: boolean, subtitles: ReturnType<typeof masterSubtitles>) {
  const stream = findHlsStream(media)
  if (!stream) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  const now = Math.floor(Date.now() / 1000)
  const token = access.mode === 'public'
    ? null
    : buildStreamToken(
        currentSigningSecret(),
        media.id,
        stream.id,
        access.mode === 'signed' && access.scope === 'admin' ? 'admin' : 'file',
        streamTokenExpiry(now, stream.duration, access.mode === 'signed' ? access.expires : null),
      )
  const body = hlsMasterPlaylist(stream, streamBase(stream.id, token), subtitles)
  const tracker = trackDelivery(event, isAdminPreview(access), { media, target: 'stream', format: 'm3u8', counted: true, streamStart: true, saving: false })
  return sendGeneratedPlaylist(event, body, `"${masterEtag(body)}"`, {
    cacheControl: streamCacheControl('master', access, now),
    disposition: contentDisposition(MASTER_PLAYLIST),
    access,
    visitorContent,
  }, tracker)
}

/** Liste générée (liste principale, sous-titres) : en-têtes communs, 304, HEAD, corps toujours entier (200 répond aussi à une plage). */
function sendGeneratedPlaylist(event: H3Event, body: string, etag: string, headers: Omit<DeliveryHeaders, 'mimeType' | 'etag'>, tracker: DeliveryTracker | null) {
  setDeliveryHeaders(event, { ...headers, mimeType: HLS_PLAYLIST_TYPE, etag })
  if (getRequestHeader(event, 'if-none-match') === etag) {
    setResponseStatus(event, 304)
    tracker?.notModified()
    return null
  }
  const length = Buffer.byteLength(body)
  setResponseHeader(event, 'Content-Length', length)
  if (event.method === 'HEAD') {
    event.node.res.end()
    return
  }
  tracker?.begin(0)
  tracker?.sent(length, true)
  return body
}

/**
 * Fichier d'un paquet (DD44) : paquet relu en base s'il est inconnu du cache (produit ailleurs depuis), accès par
 * jeton, média public ou identifiant d'API, retenue de la diffusion comme l'original, puis le fichier du stockage
 * (plages, ETag). Ni version ni redirection : un paquet disparu (nouveau fichier, relance) donne 404.
 */
async function serveStreamFile(event: H3Event, target: StreamFileTarget) {
  let media = await findDeliveryMedia(target.id)
  if (media && !findHlsStream(media, target.streamId)) media = await reloadDeliveryMedia(target.id)
  const stream = media ? findHlsStream(media, target.streamId) : null
  if (!media || !stream) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  const visitorContent = await demoVisitorGuard(event, media)
  const access = await authorizeStreamDelivery(event, media, stream.id, target.token)
  if (holdApplies({ kind: 'original' }, media, access, useVideoProcessingSettings().mode)) throw processingPending(event)

  if (target.name.startsWith(SUBTITLES_PREFIX)) return serveSubtitles(event, media, stream, target, access, visitorContent)

  const file = streamDeliverable(stream, target.name, target.extension)
  if (!file) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  // Taille enregistrée avec le paquet ; liste d'un paquet antérieur à D4-2 : lue dans le stockage.
  const size = file.size ?? (await (await useMediaStorage()).stat(file.key))?.size ?? null
  if (size === null) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  const etag = `"${file.etag}"`
  setDeliveryHeaders(event, {
    mimeType: file.mimeType,
    etag,
    cacheControl: streamCacheControl('file', access, Math.floor(Date.now() / 1000)),
    disposition: contentDisposition(`${target.name}.${target.extension}`),
    access,
    visitorContent,
  })
  const tracker = trackDelivery(event, isAdminPreview(access), { media, target: 'stream', format: formatOfMime(file.mimeType), counted: false, saving: false })
  return sendStorageObject(event, file.key, size, etag, tracker)
}

/**
 * Sous-titres déclarés dans la liste principale (DD47) : liste d'un segment générée, ou le fichier WebVTT de la
 * piste (le même que `/m/<id>/v<n>/tracks/<piste>.vtt`), sous le paquet et avec le même jeton. Seulement une piste
 * de sous-titres de ce média ; sinon 404.
 */
async function serveSubtitles(
  event: H3Event,
  media: DeliveryMedia,
  stream: NonNullable<ReturnType<typeof findHlsStream>>,
  target: StreamFileTarget,
  access: DeliveryAccess,
  visitorContent: boolean,
) {
  const trackId = target.name.slice(SUBTITLES_PREFIX.length)
  const track = masterSubtitles(await listTextTracks(media.id)).find(candidate => candidate.id === trackId)
  if (!track) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  const cache = streamCacheControl('file', access, Math.floor(Date.now() / 1000))
  if (target.extension === 'm3u8') {
    return sendGeneratedPlaylist(event, subtitlePlaylist(track.id, stream.duration), `"${stream.id}-${target.name}-m3u8"`, {
      cacheControl: cache,
      disposition: contentDisposition(`${target.name}.m3u8`),
      access,
      visitorContent,
    }, null)
  }
  const file = await resolveTrackDeliverable(media, track.id)
  const etag = `"${file.etag}"`
  setDeliveryHeaders(event, { mimeType: file.mimeType, etag, cacheControl: cache, disposition: contentDisposition(`${target.name}.vtt`), access, visitorContent })
  const tracker = trackDelivery(event, isAdminPreview(access), { media, target: 'track', format: 'vtt', counted: false, saving: false })
  return sendStorageObject(event, file.key, file.size, etag, tracker)
}

// ─── Fichiers des médias ─────────────────────────────────────────────────────

/**
 * Fichier servi : l'original, une piste de texte, un rendu ou un dérivé (`derivedRequest`).
 * `mutable` : préréglage modifiable (cache limité, revalidé).
 */
async function deliverable(
  media: DeliveryMedia,
  target: Exclude<DeliveryTarget, { kind: 'stream-master' }>,
  access: DeliveryAccess,
  beforeGenerate: () => void,
): Promise<{ object: DeliverableObject, mutable: boolean }> {
  switch (target.kind) {
    case 'original': return { object: await resolveDeliverable(media, 'original'), mutable: false }
    case 'track': return { object: await resolveTrackDeliverable(media, target.trackId), mutable: false }
    case 'rendition': {
      // Absent même après relecture du cache (pas encore produit, ou fichier remplacé depuis) : 404,
      // jamais mis en cache (Nitro marque toute réponse 404 `no-cache`) — le rendu peut arriver.
      const object = resolveRenditionDeliverable(media, target.name)
      if (!object) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
      return { object, mutable: false }
    }
    default: {
      const { request, mutable } = await derivedRequest(media, target, access, beforeGenerate)
      return { object: await resolveDeliverable(media, request), mutable }
    }
  }
}

/**
 * Dérivé demandé : un préréglage de l'espace (intégré, du projet ou global ; 404 s'il est inconnu) ou
 * des paramètres libres, soumis à la politique de l'espace (403 TRANSFORM_NOT_ALLOWED).
 */
async function derivedRequest(
  media: Media,
  target: DerivedTarget,
  access: DeliveryAccess,
  beforeGenerate: () => void,
): Promise<{ request: DerivedRequest, mutable: boolean }> {
  if (target.kind === 'transform') {
    const policy = await spaceTransformPolicy(media.projectId)
    if (!freeTransformAllowed(policy, transformGrant(access))) {
      throw mediaError(403, 'TRANSFORM_NOT_ALLOWED', {
        detail: policy === 'PRESETS'
          ? 'This space only serves presets: use a preset name instead of parameters.'
          : 'Free transformations in this space require a signed URL (or an API credential).',
      })
    }
    return { request: { transformation: target.transformation, format: target.format, free: true, beforeGenerate }, mutable: false }
  }

  const preset = await resolvePreset(media.projectId, target.preset)
  if (!preset) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (!preset.transformation) throw mediaError(400, 'INVALID_TRANSFORM', { detail: preset.error })
  return { request: { transformation: preset.transformation, format: target.format, free: false }, mutable: preset.level !== 'builtin' }
}

/**
 * Content-Disposition : nom d'origine pour l'original (en téléchargement pour un format converti, que le
 * navigateur ne lit pas), nom du média pour un rendu, nom de l'URL pour un dérivé ou une piste.
 */
function dispositionHeader(media: DeliveryMedia, target: DeliveryTarget): string {
  switch (target.kind) {
    case 'original': return contentDisposition(media.originalName, originalDisposition(media))
    case 'rendition': return contentDisposition(renditionFilename(media, target.name))
    default: return contentDisposition(decodeFilename(target.filename))
  }
}

/** Nom de fichier de l'URL (encodé) → texte, pour Content-Disposition. */
function decodeFilename(filename: string): string {
  try {
    return decodeURIComponent(filename)
  }
  catch {
    return filename
  }
}
