import type { H3Event } from 'h3'
import { extensionForMime } from '#shared/utils/media'
import type { TransformFormat } from '#shared/utils/transforms'
import { deliveryHeld, isRenditionName, RENDITION_FORMATS, type RenditionName } from '#shared/utils/video-processing'
import { alignedExpiry, signMediaAccess } from './signing'

/** Dérivé désigné par son seul nom : l'aperçu (préréglage intégré), servi en WebP. */
export type MediaVariantName = 'preview'

/** Aperçus de l'administration : liens valables 1 h, échéance alignée sur le quart d'heure. */
const ADMIN_LINK_TTL = 3600
const ADMIN_LINK_BUCKET = 900
/**
 * Vidéos de l'administration : 6 h, échéance alignée sur l'heure. Le lecteur redemande des plages avec
 * la même URL pendant toute la lecture : un lien d'une heure couperait une longue vidéo privée.
 */
const ADMIN_VIDEO_LINK_TTL = 6 * 3600
const ADMIN_VIDEO_LINK_BUCKET = 3600

export interface UrlSource {
  id: string
  version: number
  mimeType: string
  originalName: string
  title: string | null
}

/** Nom lisible pour l'URL (ASCII, sans accents) : purement indicatif, jamais utilisé pour trouver le fichier. */
export function urlSlug(value: string): string {
  const withoutExtension = value.replace(/\.[a-z0-9]{1,5}$/i, '')
  return withoutExtension
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'media'
}

/**
 * Chemin de diffusion (jamais le chemin physique) :
 *   /m/<id>/v<version>/<nom>.<ext>             fichier original
 *   /m/<id>/v<version>/preview/<nom>.webp      aperçu
 * La version change à chaque remplacement : les URL publiques sont mises en cache sans limite.
 */
export function mediaPath(media: UrlSource, variant?: MediaVariantName): string {
  if (variant) return derivedPath(media, variant, 'webp')
  const name = urlSlug(media.title || media.originalName)
  return `/m/${media.id}/v${media.version}/${name}.${extensionForMime(media.mimeType) ?? 'bin'}`
}

/**
 * Chemin d'un dérivé : `segment` = nom de préréglage ou transformation canonique
 * (shared/utils/transforms.ts, `transformationSegment`), format donné par l'extension.
 */
export function derivedPath(media: UrlSource, segment: string, format: TransformFormat): string {
  return `/m/${media.id}/v${media.version}/${segment}/${urlSlug(media.title || media.originalName)}.${format}`
}

/** Piste de texte d'une vidéo (élément `<track>`) : fichier WebVTT, identifié par la piste. */
export function trackPath(media: Pick<UrlSource, 'id' | 'version'>, trackId: string): string {
  return `/m/${media.id}/v${media.version}/tracks/${trackId}.vtt`
}

/**
 * Rendu d'une vidéo ou d'un son produit par ffmpeg (phase D3, élément `<source>`) : nom de fichier fixe
 * (`h264.mp4`, `av1.webm`, `aac.m4a`), servi sous la version courante du média comme l'original.
 */
export function renditionPath(media: Pick<UrlSource, 'id' | 'version'>, name: RenditionName): string {
  return `/m/${media.id}/v${media.version}/renditions/${name}.${RENDITION_FORMATS[name].container}`
}

/**
 * Liste principale du streaming adaptatif d'une vidéo (phase D4) : générée à la demande, servie sous la version
 * courante comme l'original (même droit signé `file`).
 */
export function streamMasterPath(media: Pick<UrlSource, 'id' | 'version'>): string {
  return `/m/${media.id}/v${media.version}/hls/master.m3u8`
}

/** Affiche d'une vidéo (attribut `poster` de `<video>`, balises `og:image`) : préréglage `full`, en JPEG. */
export function posterPath(media: UrlSource): string {
  return derivedPath(media, 'full', 'jpg')
}

/**
 * Gabarit des chemins de dérivés (API, `urlTemplate`) : `{transform}` = préréglage ou paramètres,
 * `{format}` = format de sortie, à remplacer par l'application.
 */
export function derivedPathTemplate(media: UrlSource): string {
  return `/m/${media.id}/v${media.version}/{transform}/${urlSlug(media.title || media.originalName)}.{format}`
}

/** Lien de partage d'un fichier précis, valable exactement `ttlSeconds` secondes. */
export function signedMediaPath(media: UrlSource, ttlSeconds: number, variant?: MediaVariantName): { path: string, expiresAt: Date } {
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds
  const query = signMediaAccess(media, { variant: variant ?? 'original' }, expires)
  return { path: `${mediaPath(media, variant)}?${query}`, expiresAt: new Date(expires * 1000) }
}

/** Chemins d'un média dans l'administration (`adminMediaPaths`). */
export interface AdminMediaPaths {
  url: string
  previewUrl: string | null
  posterUrl: string | null
  trackUrls: string[]
  /** Rendus d'une vidéo ou d'un son (phase D3), par nom : seulement ceux demandés (`renditionNames`). */
  renditions: Partial<Record<RenditionName, string>>
  /** Liste principale du streaming (phase D4), signée comme l'original ; à n'afficher que si la vidéo a un paquet. */
  streamUrl: string
}

/**
 * Chemins affichés dans l'administration. Un média public (hors corbeille) garde son URL
 * permanente ; un média privé ou dans la corbeille reçoit un lien signé « admin » d'environ 1 h,
 * identique pendant chaque quart d'heure (le navigateur réutilise les images en cache) — 6 h, par
 * tranche d'une heure, pour une vidéo. Le même lien couvre l'original, ses dérivés, ses pistes et ses
 * rendus (`renditionNames` : noms des rendus existants, `MediaRendition.name` ; un nom inconnu est
 * ignoré).
 *
 * Seul le lien « admin » passe la retenue de la diffusion pendant le retrait d'une piste de métadonnées
 * (§ 32.4, 503 pour les autres liens) : l'original et les rendus d'une vidéo publique retenue le
 * reçoivent aussi, sans quoi l'administration ne pourrait ni lire la vidéo ni choisir son affiche avant
 * la fin du nettoyage. Son affiche, ses dérivés et ses pistes, jamais retenus, gardent leur URL permanente.
 */
export function adminMediaPaths(
  media: UrlSource & Parameters<typeof deliveryHeld>[0] & { visibility: string, deletedAt: Date | null, posterKey?: string | null },
  withPreview: boolean,
  trackIds: readonly string[] = [],
  renditionNames: readonly string[] = [],
): AdminMediaPaths {
  const url = mediaPath(media)
  const previewUrl = withPreview ? mediaPath(media, 'preview') : null
  // Affiche d'une vidéo (attribut `poster`) : image entière réencodée, en JPEG.
  const posterUrl = media.posterKey ? posterPath(media) : null
  const trackUrls = trackIds.map(id => trackPath(media, id))
  const renditions = (suffix: string): AdminMediaPaths['renditions'] => Object.fromEntries(
    renditionNames.filter(isRenditionName).map(name => [name, `${renditionPath(media, name)}${suffix}`]),
  )

  if (media.visibility === 'PUBLIC' && !media.deletedAt) {
    // Retenue possible, quel que soit le mode de traitement (le mode `off` la lève) : un lien signé de
    // trop est sans effet, un lien permanent retenu laisserait le lecteur sur un 503. Le lien permanent
    // revient dès la levée (réécriture du fichier, qui change aussi la version, ou échec définitif).
    if (!deliveryHeld(media, 'embedded')) return { url, previewUrl, posterUrl, trackUrls, renditions: renditions(''), streamUrl: streamMasterPath(media) }
    const query = adminQuery(media)
    return { url: `${url}?${query}`, previewUrl, posterUrl, trackUrls, renditions: renditions(`?${query}`), streamUrl: `${streamMasterPath(media)}?${query}` }
  }

  const query = adminQuery(media)
  return {
    url: `${url}?${query}`,
    previewUrl: previewUrl && `${previewUrl}?${query}`,
    posterUrl: posterUrl && `${posterUrl}?${query}`,
    trackUrls: trackUrls.map(path => `${path}?${query}`),
    renditions: renditions(`?${query}`),
    streamUrl: `${streamMasterPath(media)}?${query}`,
  }
}

/**
 * Paramètres du lien signé « admin » (sans « ? ») : 1 h par quart d'heure, 6 h par heure pour une vidéo ou un son
 * (un long podcast privé ne doit pas s'interrompre).
 */
function adminQuery(media: { id: string, version: number, kind: string }): string {
  const video = media.kind === 'VIDEO' || media.kind === 'AUDIO'
  const expires = alignedExpiry(
    Math.floor(Date.now() / 1000),
    video ? ADMIN_VIDEO_LINK_TTL : ADMIN_LINK_TTL,
    video ? ADMIN_VIDEO_LINK_BUCKET : ADMIN_LINK_BUCKET,
  )
  return signMediaAccess(media, { scope: 'admin' }, expires)
}

/**
 * Base absolue des URL de diffusion : NUXT_MEDIA_PUBLIC_URL (CDN, domaine dédié), sinon
 * NUXT_SITE_URL (domaine de l'application), sinon l'origine de la requête.
 */
export function mediaBaseUrl(event: H3Event): string {
  const { siteUrl, media } = useRuntimeConfig(event)
  const base = media.publicUrl || siteUrl || getRequestURL(event).origin
  return base.replace(/\/+$/, '')
}
