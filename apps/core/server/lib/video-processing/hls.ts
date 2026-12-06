import {
  HLS_RUNG_PROFILES,
  type HlsMode,
  type HlsRungProfile,
  hlsRungName,
} from '#shared/utils/video-processing'
import { fitShortSide } from './dimensions'

/**
 * Streaming adaptatif HLS (phase D4, .claude/architecture-streaming.md, DD38 à DD42) : règles pures,
 * testées (tests/hls.test.ts), sans ffmpeg ni stockage :
 *   - **échelle** d'une vidéo : définitions produites d'après ses dimensions et NUXT_VIDEO_HLS_LADDER, jamais
 *     plus grandes que la source ;
 *   - **listes des définitions** écrites par ffmpeg : analysées strictement (seules les balises attendues, un
 *     seul nom de fichier, plages contiguës), puis **réécrites** sous une forme canonique — jamais servies
 *     telles quelles ;
 *   - **débits** annoncés (`BANDWIDTH`, `AVERAGE-BANDWIDTH`) calculés d'après les plages d'octets.
 */

/** Une définition inférieure n'est produite que si son petit côté est sous ce rapport de celui du dessus. */
export const LOWER_RUNG_RATIO = 0.85
/** Segments au plus dans une liste (3 h en segments de 4 s : 2 700) : une liste hostile ou cassée est refusée. */
export const MAX_SEGMENTS = 20_000
/** Taille au plus d'une liste lue (une liste de 20 000 segments fait ≈ 1,2 Mo). */
export const MAX_PLAYLIST_BYTES = 4 * 1024 * 1024
/** Codec RFC 6381 du son des paquets : AAC-LC (encodeur `aac` de ffmpeg). */
export const HLS_AUDIO_CODECS = 'mp4a.40.2'
/** Type MIME d'une liste HLS. */
export const HLS_PLAYLIST_TYPE = 'application/vnd.apple.mpegurl'

// ─── Échelle ─────────────────────────────────────────────────────────────────

/** Définition à produire : nom (`720p`), dimensions affichées paires, réglages d'encodage. */
export interface HlsRung {
  name: string
  width: number
  height: number
  /** Débit plafonné (bit/s) et tampon du plafond (bit). */
  maxrate: number
  bufsize: number
  crf: number
}

/** Réglages de la plus petite définition du tableau dont le petit côté atteint `shortSide` (la plus basse sinon). */
function profileFor(shortSide: number): HlsRungProfile {
  const fitting = HLS_RUNG_PROFILES.filter(profile => profile.shortSide >= shortSide)
  return fitting.at(-1) ?? HLS_RUNG_PROFILES.at(-1)!
}

function rung(width: number, height: number, side: number, baseCrf: number): HlsRung {
  const size = fitShortSide(width, height, side)
  const shortSide = Math.min(size.width, size.height)
  const profile = profileFor(shortSide)
  return {
    name: hlsRungName(shortSide),
    width: size.width,
    height: size.height,
    maxrate: profile.maxrate,
    bufsize: profile.bufsize,
    crf: Math.min(51, baseCrf + profile.crfOffset),
  }
}

/**
 * Échelle d'une vidéo (DD39), de la plus haute à la plus basse définition : en tête, la source ramenée au plus
 * grand petit côté de `ladder` (jamais agrandie : une source 720p commence à 720p, une source de 1 000 px à
 * 1 000 px) ; puis chaque côté de `ladder` nettement plus petit (sous 85 % du côté précédent retenu : une
 * source de 500 px ne reçoit pas de 480p presque identique). Dimensions affichées (rotation comprise), paires.
 */
export function hlsRungs(width: number, height: number, ladder: readonly number[], baseCrf: number): HlsRung[] {
  if (ladder.length === 0 || width < 1 || height < 1) return []
  const top = rung(width, height, Math.min(Math.min(width, height), Math.max(...ladder)), baseCrf)
  const rungs = [top]
  let previous = Math.min(top.width, top.height)
  for (const side of [...ladder].sort((a, b) => b - a)) {
    if (side >= previous * LOWER_RUNG_RATIO) continue
    const next = rung(width, height, side, baseCrf)
    rungs.push(next)
    previous = Math.min(next.width, next.height)
  }
  return rungs
}

/**
 * Définitions du streaming d'une vidéo, ou null s'il n'est pas produit (DD40) : `off` → null ; `auto` →
 * seulement pour une vidéo de durée connue d'au moins `minDuration` secondes et d'au moins deux définitions ;
 * `always` → toujours (une seule définition pour une petite vidéo).
 */
export function streamingRungs(
  settings: { hls: HlsMode, hlsMinDuration: number, hlsLadder: readonly number[], crf: number },
  video: { width: number, height: number },
  duration: number | null,
): HlsRung[] | null {
  if (settings.hls === 'off') return null
  const rungs = hlsRungs(video.width, video.height, settings.hlsLadder, settings.crf)
  if (rungs.length === 0) return null
  if (settings.hls === 'auto' && (duration === null || duration < settings.hlsMinDuration || rungs.length < 2)) return null
  return rungs
}

// ─── Listes des définitions ──────────────────────────────────────────────────

/** Plage d'octets d'un fichier : début et longueur. */
export interface PlaylistRange {
  offset: number
  length: number
}

/** Liste d'une définition (ou du son) : en-tête d'initialisation et segments, tous dans un même fichier. */
export interface MediaPlaylist {
  map: PlaylistRange
  segments: { duration: number, range: PlaylistRange }[]
}

/** Liste refusée (contenu inattendu) : la sortie de ffmpeg est jetée. */
export class PlaylistError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlaylistError'
  }
}

const RANGE = /^(\d{1,12})@(\d{1,13})$/
const SIMPLE_TAGS = new Set(['#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MEDIA-SEQUENCE:0'])

function parseRange(value: string, line: number): PlaylistRange {
  const match = RANGE.exec(value)
  if (!match) throw new PlaylistError(`Plage d'octets invalide (ligne ${line}).`)
  return { length: Number(match[1]), offset: Number(match[2]) }
}

/**
 * Analyse stricte d'une liste écrite par ffmpeg pour `file` (`-hls_flags single_file`, `-hls_segment_type
 * fmp4`) : seules les balises attendues, chaque segment désigne `file` avec une plage explicite, en-tête
 * d'initialisation au début, plages contiguës, liste terminée (`EXT-X-ENDLIST`). Toute autre ligne (adresse,
 * chemin, clé de chiffrement, balise inconnue) la fait refuser.
 */
export function parseMediaPlaylist(text: string, file: string): MediaPlaylist {
  if (text.length > MAX_PLAYLIST_BYTES) throw new PlaylistError('Liste trop longue.')
  const lines = text.split(/\r?\n/).map(line => line.trimEnd())
  let map: PlaylistRange | null = null
  const segments: MediaPlaylist['segments'] = []
  let pending: { duration: number, range: PlaylistRange | null } | null = null
  let started = false
  let ended = false

  for (const [index, line] of lines.entries()) {
    const number = index + 1
    if (line === '') continue
    if (ended) throw new PlaylistError(`Contenu après la fin de la liste (ligne ${number}).`)
    if (!started) {
      if (line !== '#EXTM3U') throw new PlaylistError('En-tête #EXTM3U absent.')
      started = true
      continue
    }
    if (SIMPLE_TAGS.has(line) || /^#EXT-X-VERSION:\d{1,2}$/.test(line) || /^#EXT-X-TARGETDURATION:\d{1,5}$/.test(line)) continue
    if (line.startsWith('#EXT-X-MAP:')) {
      const match = /^#EXT-X-MAP:URI="([^"]+)",BYTERANGE="([^"]+)"$/.exec(line)
      if (!match || match[1] !== file || map || segments.length > 0 || pending) throw new PlaylistError(`En-tête d'initialisation inattendu (ligne ${number}).`)
      map = parseRange(match[2]!, number)
      continue
    }
    if (line.startsWith('#EXTINF:')) {
      const match = /^#EXTINF:(\d{1,6}(?:\.\d{1,9})?),$/.exec(line)
      const duration = match ? Number(match[1]) : Number.NaN
      if (!match || pending || !(duration > 0)) throw new PlaylistError(`Durée de segment invalide (ligne ${number}).`)
      pending = { duration, range: null }
      continue
    }
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      if (!pending || pending.range) throw new PlaylistError(`Plage d'octets inattendue (ligne ${number}).`)
      pending.range = parseRange(line.slice('#EXT-X-BYTERANGE:'.length), number)
      continue
    }
    if (line === '#EXT-X-ENDLIST') {
      if (pending) throw new PlaylistError(`Segment incomplet avant la fin (ligne ${number}).`)
      ended = true
      continue
    }
    if (line === file) {
      if (!pending?.range) throw new PlaylistError(`Segment sans durée ou sans plage (ligne ${number}).`)
      segments.push({ duration: pending.duration, range: pending.range })
      pending = null
      if (segments.length > MAX_SEGMENTS) throw new PlaylistError('Trop de segments.')
      continue
    }
    throw new PlaylistError(`Ligne inattendue (ligne ${number}).`)
  }

  if (!map) throw new PlaylistError('En-tête d\'initialisation absent.')
  if (!ended) throw new PlaylistError('Fin de liste absente (#EXT-X-ENDLIST).')
  if (segments.length === 0) throw new PlaylistError('Aucun segment.')
  if (map.offset !== 0 || map.length === 0) throw new PlaylistError('En-tête d\'initialisation mal placé.')
  let end = map.length
  for (const segment of segments) {
    if (segment.range.offset !== end || segment.range.length === 0) throw new PlaylistError('Plages d\'octets non contiguës.')
    end += segment.range.length
  }
  return { map, segments }
}

/** Fin de la dernière plage (octets couverts par la liste depuis le début du fichier). */
export function playlistEnd(playlist: MediaPlaylist): number {
  const last = playlist.segments.at(-1)!
  return last.range.offset + last.range.length
}

/** Durée totale (s) des segments. */
export function playlistDuration(playlist: MediaPlaylist): number {
  return playlist.segments.reduce((sum, segment) => sum + segment.duration, 0)
}

/** Durée cible (`EXT-X-TARGETDURATION`) : durée de segment la plus longue, arrondie à l'entier le plus proche (RFC 8216, § 4.3.3.1). */
export function targetDuration(playlist: MediaPlaylist): number {
  return Math.max(1, ...playlist.segments.map(segment => Math.round(segment.duration)))
}

/**
 * Liste canonique d'une définition, servie telle quelle (DD42) : adresses **relatives** (`file` seul, sans
 * chemin), pour que le jeton d'accès placé dans le chemin de la liste soit repris par chaque segment (DD44).
 */
export function writeMediaPlaylist(playlist: MediaPlaylist, file: string): string {
  if (!/^[\w.-]{1,64}$/.test(file)) throw new PlaylistError('Nom de fichier invalide.')
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${targetDuration(playlist)}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MAP:URI="${file}",BYTERANGE="${playlist.map.length}@${playlist.map.offset}"`,
  ]
  for (const segment of playlist.segments) {
    lines.push(`#EXTINF:${segment.duration.toFixed(6)},`, `#EXT-X-BYTERANGE:${segment.range.length}@${segment.range.offset}`, file)
  }
  lines.push('#EXT-X-ENDLIST', '')
  return lines.join('\n')
}

// ─── Paquet enregistré (`MediaStream.variants`) ──────────────────────────────

/**
 * Une définition (ou le son) d'un paquet, telle qu'enregistrée. Débits **propres** au fichier (vidéo seule ou
 * son seul) : la liste principale additionne ceux de la vidéo et du son (DD43).
 */
export interface StreamVariant {
  /** `1080p`… ou `audio` (HLS_FILE_NAME). */
  name: string
  type: 'video' | 'audio'
  /** Dimensions affichées (vidéo), null pour le son. */
  width: number | null
  height: number | null
  /** Images par seconde (vidéo) si connue. */
  frameRate: number | null
  /** Chaîne RFC 6381 (`avc1.640028`, `mp4a.40.2`). */
  codecs: string
  /** Débit de pointe et débit moyen des segments (bit/s). */
  bandwidth: number
  averageBandwidth: number
  segments: number
  size: number
  checksum: string
  fileKey: string
  playlistKey: string
  /** Taille de la liste (octets) ; null pour un paquet antérieur à la phase D4-2 (taille lue dans le stockage). */
  playlistSize: number | null
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Définitions lues en base (JSON quelconque) : entrée incomplète ou nom inattendu ignorés. */
export function parseStreamVariants(value: unknown): StreamVariant[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw): StreamVariant[] => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const { name, type, codecs, fileKey, playlistKey, checksum } = item
    if (typeof name !== 'string' || !/^(?:\d{3,4}p|audio)$/.test(name) || (type !== 'video' && type !== 'audio')) return []
    if (typeof codecs !== 'string' || typeof fileKey !== 'string' || typeof playlistKey !== 'string' || typeof checksum !== 'string') return []
    if (!finite(item.bandwidth) || !finite(item.averageBandwidth) || !finite(item.size) || !finite(item.segments)) return []
    const dimension = (field: unknown) => (finite(field) ? field : null)
    return [{
      name,
      type,
      width: dimension(item.width),
      height: dimension(item.height),
      frameRate: dimension(item.frameRate),
      codecs,
      bandwidth: item.bandwidth,
      averageBandwidth: item.averageBandwidth,
      segments: item.segments,
      size: item.size,
      checksum,
      fileKey,
      playlistKey,
      playlistSize: finite(item.playlistSize) ? item.playlistSize : null,
    }]
  })
}

// ─── Débits ──────────────────────────────────────────────────────────────────

/**
 * Débit de pointe (bit/s) d'une liste, au sens de la RFC 8216bis : plus fort débit d'une suite de segments
 * consécutifs dont la durée totale est comprise entre 0,5 et 1,5 fois la durée cible. Un court segment final
 * ne compte donc pas seul. Aucune suite dans cet intervalle (vidéo plus courte qu'un demi-segment) : débit
 * moyen. Arrondi à l'entier supérieur.
 */
export function peakBitrate(playlist: MediaPlaylist): number {
  const target = targetDuration(playlist)
  const { segments } = playlist
  let peak = 0
  for (let start = 0; start < segments.length; start++) {
    let bytes = 0
    let duration = 0
    for (let end = start; end < segments.length; end++) {
      bytes += segments[end]!.range.length
      duration += segments[end]!.duration
      if (duration > target * 1.5) break
      if (duration >= target * 0.5) peak = Math.max(peak, bytes * 8 / duration)
    }
  }
  return Math.ceil(peak > 0 ? peak : averageBitrate(playlist))
}

/** Débit moyen (bit/s) des segments (sans l'en-tête d'initialisation), arrondi à l'entier supérieur. */
export function averageBitrate(playlist: MediaPlaylist): number {
  const bytes = playlist.segments.reduce((sum, segment) => sum + segment.range.length, 0)
  const duration = playlistDuration(playlist)
  return duration > 0 ? Math.ceil(bytes * 8 / duration) : 0
}

/**
 * Segments alignés entre les définitions (même nombre, mêmes durées à 50 ms près) : condition pour qu'un
 * lecteur change de définition à chaque segment sans saut. Les images clés forcées toutes les 2 s le
 * garantissent ; un écart signale une sortie fautive.
 */
export function alignedSegments(playlists: readonly MediaPlaylist[]): boolean {
  const [first, ...others] = playlists
  if (!first) return true
  return others.every(other => other.segments.length === first.segments.length
    && other.segments.every((segment, index) => Math.abs(segment.duration - first.segments[index]!.duration) <= 0.05))
}
