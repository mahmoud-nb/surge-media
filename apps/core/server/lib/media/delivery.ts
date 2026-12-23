import type { H3Event } from 'h3'
import { CONVERTED_MIME_TYPES, hasPosterImage } from '#shared/utils/media'
import type { TokenScope } from '#shared/utils/permissions'
import type { TransformGrant } from '#shared/utils/transforms'
import { videoMetadata } from '#shared/utils/video'
import { deliveryHeld, type VideoProcessingMode } from '#shared/utils/video-processing'
import type { Media, MediaRendition, MediaStream } from '../../generated/prisma/client'
import { touchCredential } from '../access/credentials'
import { isReachable, principalReach } from '../access/reach'
import { browserGuard, principalLibraryScopes, principalProjectScopes, resolvePrincipal } from '../access/principal'
import { getProjectState } from '../projects/state'
import { deliveryVariant, derivedSegment, type DeliveryTarget } from './delivery-path'
import { mediaError } from './errors'
import { findRendition } from './renditions'
import { acceptedSigningSecrets, verifyMediaSignature, type SignatureScope } from './signing'
import { checkStreamToken } from './streaming'
import { derivedPath, mediaPath, renditionPath, streamMasterPath, trackPath, type UrlSource } from './urls'

/**
 * Diffusion des médias (/m/…) : contrôle d'accès et règles de la réponse (analyse des chemins :
 * delivery-path.ts ; fichiers : variants.ts, tracks.ts, renditions.ts). Le chemin physique n'est jamais
 * exposé : l'URL ne contient que l'identifiant, la version, la transformation et un nom indicatif.
 * Les décisions pures (relecture du cache, redirection, retenue, disposition) sont testées dans
 * tests/renditions-delivery.test.ts.
 */

export { parseDeliveryPath, type DeliveryTarget } from './delivery-path'

/** Mode d'accès accordé, qui détermine la mise en cache de la réponse. */
export type DeliveryAccess
  /** `signed` : signature permanente d'un dérivé précis (média public). */
  = | { mode: 'public', signed: boolean }
  /** `scope` null : cible exacte. */
    | { mode: 'signed', expires: number, scope: SignatureScope | null }
    | { mode: 'credential' }

/**
 * Diffusion sans cookie (aucune session lue) :
 *   - média public : libre ; une signature permanente (dérivé précis) y est aussi acceptée ;
 *   - média privé : lien signé valable (fichier précis, droit « derived » ou « admin »), ou
 *     identifiant d'API (`Authorization: Bearer`) ayant `media:read` dans l'espace du média
 *     (jamais une clé publique ; jamais une clé secrète ou un jeton personnel depuis un navigateur ;
 *     un jeton délégué depuis une origine autorisée du projet) ;
 *   - média dans la corbeille : 404, sauf lien signé « admin » (aperçus de l'administration).
 */
export async function authorizeDelivery(event: H3Event, media: Media, target: DeliveryTarget): Promise<DeliveryAccess> {
  const query = getQuery(event)
  if (query.sig !== undefined || query.exp !== undefined) {
    const check = verifyMediaSignature({ mediaId: media.id, version: media.version, variant: deliveryVariant(target) }, query)
    if (check.status === 'valid') {
      // Signature permanente : seulement pour un média public (un média privé exige une échéance).
      if (check.expires === null) {
        if (!media.deletedAt && media.visibility === 'PUBLIC') return { mode: 'public', signed: true }
      }
      else if (!media.deletedAt || check.scope === 'admin') {
        return { mode: 'signed', expires: check.expires, scope: check.scope }
      }
    }
    // Corbeille : on ne révèle pas que le média existe.
    if (media.deletedAt) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    throw mediaError(403, check.status === 'expired' ? 'SIGNATURE_EXPIRED' : 'SIGNATURE_INVALID')
  }

  if (media.deletedAt) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (media.visibility === 'PUBLIC') return { mode: 'public', signed: false }
  const authorization = getRequestHeader(event, 'authorization')
  if (authorization) {
    await authorizeCredential(event, authorization, media)
    return { mode: 'credential' }
  }
  throw mediaError(403, 'MEDIA_FORBIDDEN')
}

/**
 * Accès à un fichier d'un paquet de streaming (phase D4-2, DD44), sans cookie ni accès à la base :
 *   - jeton du chemin (inséré par la liste principale) : valable pour ce média et ce paquet, non échu ; un média
 *     dans la corbeille n'est servi qu'à un jeton « admin » ;
 *   - sans jeton : média public, ou identifiant d'API (comme le reste de /m/ : un lecteur qui sait envoyer
 *     l'en-tête `Authorization`, hls.js par exemple) ;
 *   - corbeille : 404 (son existence n'est pas révélée).
 */
export async function authorizeStreamDelivery(event: H3Event, media: Media, streamId: string, token: string | null): Promise<DeliveryAccess> {
  if (token !== null) {
    const check = checkStreamToken(acceptedSigningSecrets(), media.id, streamId, token, Math.floor(Date.now() / 1000))
    if (check.status === 'valid' && (!media.deletedAt || check.scope === 'admin')) {
      return { mode: 'signed', expires: check.expires, scope: check.scope === 'admin' ? 'admin' : null }
    }
    if (media.deletedAt) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    throw mediaError(403, check.status === 'expired' ? 'SIGNATURE_EXPIRED' : 'SIGNATURE_INVALID')
  }
  if (media.deletedAt) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  if (media.visibility === 'PUBLIC') return { mode: 'public', signed: false }
  const authorization = getRequestHeader(event, 'authorization')
  if (authorization) {
    await authorizeCredential(event, authorization, media)
    return { mode: 'credential' }
  }
  throw mediaError(403, 'MEDIA_FORBIDDEN')
}

/**
 * Identifiant d'API présenté pour un média privé : 401 s'il n'est pas valable, 403 sans `media:read`. Partagé
 * avec les fichiers des paquets de streaming (route /m/, phase D4).
 */
export async function authorizeCredential(event: H3Event, authorization: string, media: Media): Promise<void> {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization)
  const resolution = match ? await resolvePrincipal(match[1]!) : { ok: false as const, code: 'TOKEN_INVALID' as const }
  if (!resolution.ok) {
    setResponseHeader(event, 'WWW-Authenticate', 'Bearer realm="SurgeMedia", error="invalid_token"')
    throw createError({ statusCode: 401, statusMessage: resolution.code, data: { code: resolution.code } })
  }
  const { principal } = resolution
  const refused = await browserGuard(event, principal)
  if (refused) throw createError({ statusCode: 403, statusMessage: refused, data: { code: refused } })

  let scopes: TokenScope[] = []
  if (media.projectId) {
    const project = await getProjectState(media.projectId)
    // Projet archivé : ses identifiants sont refusés.
    if (project && !project.archived) scopes = await principalProjectScopes(principal, project)
  }
  else {
    scopes = principalLibraryScopes(principal)
  }
  // Une clé publique ne lit jamais un média privé ; un jeton délégué seulement avec media:read, et dans son dossier.
  if (principal.type === 'publishable' || !scopes.includes('media:read')) throw mediaError(403, 'MEDIA_FORBIDDEN')
  if (!isReachable(await principalReach(principal), media.folderId)) throw mediaError(403, 'MEDIA_FORBIDDEN')
  if (!principal.delegated) touchCredential(principal.credential, getRequestIP(event))
}

/** Droit présenté pour une transformation libre (politique de l'espace : shared/utils/transforms.ts). */
export function transformGrant(access: DeliveryAccess): TransformGrant {
  if (access.mode === 'public') return access.signed ? 'exact' : 'none'
  if (access.mode === 'signed') return access.scope ?? 'exact'
  return 'credential'
}

/**
 * Une nouvelle génération libre est-elle soumise au débit par IP ? Non si l'appelant a été
 * authentifié (identifiant d'API) ou si l'URL a été signée pour cette cible précise (par le serveur
 * de l'application ou l'administration) ; oui sans signature ou avec le droit élargi « derived ».
 */
export function generationRateLimited(access: DeliveryAccess): boolean {
  const grant = transformGrant(access)
  return grant === 'none' || grant === 'derived'
}

/**
 * Cache HTTP selon le mode d'accès. `mutableMaxAge` : fichier public dont le contenu peut changer
 * sous la même URL (préréglage global ou de projet, modifiable) → mis en cache pour cette durée,
 * puis revalidé (ETag), au lieu d'`immutable`.
 */
export function cacheControl(access: DeliveryAccess, mutableMaxAge?: number): string {
  switch (access.mode) {
    // URL versionnée : son contenu ne change jamais (sauf préréglage modifiable).
    case 'public': return mutableMaxAge ? `public, max-age=${mutableMaxAge}` : 'public, max-age=31536000, immutable'
    // Lien signé : jamais au-delà de son échéance, et pas dans les caches partagés.
    case 'signed': return `private, max-age=${Math.max(0, Math.min(access.expires - Math.floor(Date.now() / 1000), 3600))}`
    // Identifiant d'API : réponse propre à l'appelant, toujours revalidée (ETag).
    case 'credential': return 'private, no-cache'
  }
}

/** Rendus et paquets de streaming connus d'un média (ligne du cache de diffusion). */
interface KnownRenditions {
  renditions: readonly Pick<MediaRendition, 'name' | 'container'>[]
  /** Paquets de streaming (phase D4) ; absent = aucun. */
  streams?: readonly Pick<MediaStream, 'protocol'>[]
}

/**
 * Le média en cache doit-il être relu avant de répondre (cache.ts, `reloadDeliveryMedia`) ? Oui pour une
 * version plus récente que la sienne : sans relecture, l'URL serait redirigée vers l'ancienne version,
 * dont le fichier a pu être supprimé (réécriture sans perte par un processus de travail). Oui, à sa
 * version, pour un fichier qu'il ne connaît pas et qu'un processus de travail ou une autre instance a pu
 * produire depuis sans changer la version (l'invalidation du cache est locale au processus qui écrit) :
 * un rendu absent, un paquet de streaming absent (liste principale, phase D4), ou un dérivé d'une vidéo sans
 * affiche (affiche extraite par le serveur, première affiche de DD18). Jamais pour une ancienne version : la
 * redirection suffit.
 */
export function deliveryReloadNeeded(
  target: DeliveryTarget,
  media: { version: number, kind: string, posterKey: string | null } & KnownRenditions,
): boolean {
  if (target.version !== media.version) return target.version > media.version
  switch (target.kind) {
    case 'rendition': return !findRendition(media, target.name)
    case 'stream-master': return !(media.streams ?? []).some(stream => stream.protocol === 'hls')
    case 'preset':
    case 'transform': return hasPosterImage(media.kind) && !media.posterKey
    default: return false
  }
}

/**
 * Adresse courante d'une cible demandée sous une ancienne version (redirection 302) : le même fichier à
 * la version du média. Un rendu absent de la version courante (fichier remplacé, rendu pas encore
 * refait) renvoie vers l'original, toujours présent.
 */
export function currentTargetPath(media: UrlSource & KnownRenditions, target: DeliveryTarget): string {
  switch (target.kind) {
    case 'original': return mediaPath(media)
    case 'track': return trackPath(media, target.trackId)
    case 'rendition': return findRendition(media, target.name) ? renditionPath(media, target.name) : mediaPath(media)
    case 'stream-master': return streamMasterPath(media)
    default: return derivedPath(media, derivedSegment(target), target.format)
  }
}

/**
 * Diffusion retenue pour cette demande (§ 32.4, 503 PROCESSING_PENDING) ? Seulement l'original, ses rendus et
 * son streaming (phase D4 : la route y soumet aussi les fichiers des paquets), qui contiennent encore la piste
 * de métadonnées de l'appareil (positions GPS…) ; l'affiche, ses
 * dérivés et les pistes de texte restent servis. Un lien « admin » passe : l'administration lit la vidéo
 * pendant le traitement. Décidée d'après la ligne en cache : un cache en retard ne fait que prolonger la
 * retenue (au plus 60 s) ; il ne la lève jamais trop tôt, car une version plus récente que la sienne est
 * toujours relue avant d'être servie (`deliveryReloadNeeded`).
 */
export function holdApplies(
  target: Pick<DeliveryTarget, 'kind'>,
  media: Parameters<typeof deliveryHeld>[0],
  access: DeliveryAccess,
  mode: VideoProcessingMode,
): boolean {
  if (target.kind !== 'original' && target.kind !== 'rendition' && target.kind !== 'stream-master') return false
  if (access.mode === 'signed' && access.scope === 'admin') return false
  return deliveryHeld(media, mode)
}

/**
 * Content-Security-Policy des fichiers servis par /m/, pour le document ouvert quand l'adresse l'est dans un onglet
 * (sans effet sur un `<video>` ou un `<img>` intégré dans une page) :
 * - `default-src 'none'` : aucun script, rien chargé d'ailleurs ;
 * - `img-src` et `media-src` 'self' : le lecteur que le navigateur crée pour une image, une vidéo ou un son charge
 *   ce même fichier (sans `media-src`, Chromium bloque la vidéo : constaté le 2026-10-18) ;
 * - `sandbox` (origine opaque, ni scripts, ni formulaires, ni fenêtres) : défense en profondeur si un fichier
 *   actif (HTML, SVG…) était un jour servi depuis le domaine de l'administration. **Pas pour `video/*` et
 *   `audio/*`** : servis avec leur type détecté à l'envoi et `nosniff`, ils ne s'ouvrent que dans le lecteur du
 *   navigateur, jamais comme une page ; `sandbox` n'y protège de rien et empêche des navigateurs de lire le fichier
 *   (requête du lecteur refusée depuis l'origine opaque, constaté dans celui de l'application de bureau).
 * À revoir avant d'accepter un nouveau type de fichier (SVG, PDF, documents) : cet en-tête, la disposition
 * (`attachment`) et un domaine de diffusion distinct pour les fichiers actifs (`NUXT_MEDIA_PUBLIC_URL`).
 */
export function deliveryCsp(mimeType: string): string {
  const base = 'default-src \'none\'; img-src \'self\'; media-src \'self\''
  return /^(?:video|audio)\//i.test(mimeType) ? base : `${base}; sandbox`
}

/** `inline` : affiché par le navigateur ; `attachment` : proposé en téléchargement. */
export type ContentDispositionType = 'inline' | 'attachment'

/**
 * Disposition de l'original. Une vidéo d'un format converti (MKV, AVI…, phase D3) n'est jamais lue par
 * `<video>` ni par le navigateur : proposée en téléchargement plutôt qu'affichée en lecteur cassé (la
 * lecture passe par son rendu H.264) ; de même un son d'un format converti (AIFF, WMA…, audio A2), lu par son rendu
 * AAC. Le type MIME suffit avant l'analyse par ffprobe ; `playback: none`
 * couvre toute autre vidéo déclarée illisible par ses métadonnées.
 */
export function originalDisposition(media: { kind: string, mimeType: string, metadata: unknown }): ContentDispositionType {
  if (CONVERTED_MIME_TYPES.includes(media.mimeType)) return 'attachment'
  return media.kind === 'VIDEO' && videoMetadata(media.metadata)?.playback === 'none' ? 'attachment' : 'inline'
}

/** En-tête Content-Disposition (affichage dans le navigateur ou téléchargement, nom lisible si téléchargé). */
export function contentDisposition(filename: string, disposition: ContentDispositionType = 'inline'): string {
  const ascii = filename.normalize('NFD').replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '_') || 'media'
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}
