import { audioMetadata, audioSourceType, isConvertedAudioContainer } from '#shared/utils/audio'
import { videoMetadata, videoSourceType } from '#shared/utils/video'
import { isRenditionName, RENDITION_NAMES, type RenditionName } from '#shared/utils/video-processing'
import type { Media, MediaJob, MediaRendition, MediaStream, Prisma } from '../../generated/prisma/client'

/**
 * Sources de lecture d'une vidéo ou d'un son (contrat `sources[]`, phase D3, architecture § 35 ; audio :
 * architecture-audio.md § 10) : liste ordonnée par préférence, prête pour `<video>` ou `<audio>` avec des
 * `<source src type>` — le navigateur prend la première qu'il sait lire. Partagée par l'API v1 (URL absolues,
 * signées si privé) et l'administration (chemins relatifs, liens « admin »).
 *
 * Règle :
 *   - rendus présents → les rendus, AV1 d'abord (plus léger, pas lu partout), H.264 en dernier (lu
 *     partout) ; l'original reste dans `url` ;
 *   - aucun rendu → l'original seul s'il est lisible (`playback` ≠ `none`), `type` avec ses codecs ;
 *   - un rendu AV1 sans rendu H.264 (cas anormal : rendu H.264 perdu) garde l'original en dernier recours
 *     s'il est lisible, pour les navigateurs sans AV1 ;
 *   - image, ou format converti (MKV, AIFF…) sans rendu → `[]` (l'original n'est proposé qu'en téléchargement) ;
 *   - son → le rendu AAC s'il existe (lu partout, souvent bien plus léger), puis l'original s'il n'est pas d'un format
 *     converti, `type` avec ses codecs quand ils sont utiles (`audio/ogg; codecs="opus"`) : architecture-audio-a2.md § 8.
 *
 * Signature : le droit `file` couvre l'original et ses rendus (même vidéo, même public, DD33) ; `link` reçoit
 * donc le même suffixe de signature pour toutes les entrées. Fonction pure, testée.
 */

/** Une source de `<video>` ou d'`<audio>`. `rendition` : nom du rendu, null = fichier original. */
export interface PlaybackSource {
  url: string
  /** Type MIME avec codecs (`video/mp4; codecs="avc1.640028, mp4a.40.2"`), pour l'attribut `type`. */
  type: string
  /** null pour un son. */
  width: number | null
  height: number | null
  /** Débit moyen (bit/s), null s'il est inconnu. */
  bitrate: number | null
  size: number
  rendition: RenditionName | null
}

/** Champs d'un rendu lus pour ses sources. */
export type SourceRendition = Pick<MediaRendition, 'name' | 'mimeType' | 'codecs' | 'width' | 'height' | 'bitrate' | 'size'>

/** Champs d'un média lus pour ses sources. */
export type SourceMedia = Pick<Media, 'kind' | 'mimeType' | 'metadata' | 'width' | 'height' | 'size'>

/**
 * « Dernière tâche » d'un média : la tâche active s'il y en a une (`finishedAt` null : en file, en cours,
 * ou rendue à la file pour un nouvel essai), sinon la dernière terminée. Pas simplement la plus récente :
 * deux rattrapages simultanés (jobs.ts, `catchUpJobs`) gardent la plus ancienne et annulent l'autre, qui
 * masquerait alors l'avancement, l'erreur et les avertissements de la tâche qui tourne. Identifiant en
 * dernier : ordre stable à la milliseconde près.
 */
const LATEST_JOB = {
  orderBy: [{ finishedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
} satisfies Prisma.MediaJobFindManyArgs

/**
 * Relations d'un média lues pour ses sources et son traitement (fiche de l'administration, API v1) : ses
 * rendus, ses paquets de streaming (phase D4) et sa dernière tâche. Jamais dans les listes de
 * l'administration (requêtes légères).
 */
export const PROCESSING_INCLUDE = {
  renditions: true,
  streams: true,
  jobs: LATEST_JOB,
} as const

/** Média lu avec `PROCESSING_INCLUDE`. `jobs` : la dernière tâche seulement (0 ou 1 élément, voir LATEST_JOB). */
export interface ProcessingRelations {
  renditions: MediaRendition[]
  streams: MediaStream[]
  jobs: MediaJob[]
}

/** Sources d'un son : rendu AAC (audio A2), puis l'original s'il a des métadonnées audio et se lit tel quel. */
function audioSources(media: SourceMedia, renditions: readonly SourceRendition[], link: (rendition: RenditionName | null) => string): PlaybackSource[] {
  const sources: PlaybackSource[] = renditions.filter(rendition => rendition.name === 'aac').map(rendition => ({
    url: link('aac'),
    type: audioSourceType(rendition.mimeType, rendition.codecs || null),
    width: null,
    height: null,
    bitrate: rendition.bitrate,
    size: rendition.size,
    rendition: 'aac',
  }))
  const metadata = audioMetadata(media.metadata)
  if (metadata && !isConvertedAudioContainer(metadata.container)) {
    sources.push({
      url: link(null),
      type: audioSourceType(media.mimeType, metadata.codecs),
      width: null,
      height: null,
      bitrate: metadata.bitrate,
      size: media.size,
      rendition: null,
    })
  }
  return sources
}

/** Sources d'un média (voir l'en-tête) ; `link(null)` = adresse de l'original, `link(nom)` = celle d'un rendu. */
export function playbackSources(
  media: SourceMedia,
  renditions: readonly SourceRendition[],
  link: (rendition: RenditionName | null) => string,
): PlaybackSource[] {
  if (media.kind === 'AUDIO') return audioSources(media, renditions, link)
  if (media.kind !== 'VIDEO') return []
  const byName = new Map<RenditionName, SourceRendition>()
  for (const rendition of renditions) {
    if (isRenditionName(rendition.name)) byName.set(rendition.name, rendition)
  }
  const sources: PlaybackSource[] = RENDITION_NAMES.flatMap((name) => {
    const rendition = byName.get(name)
    if (!rendition) return []
    return [{
      url: link(name),
      type: videoSourceType(rendition.mimeType, rendition.codecs || null),
      width: rendition.width,
      height: rendition.height,
      bitrate: rendition.bitrate,
      size: rendition.size,
      rendition: name,
    }]
  })
  const metadata = videoMetadata(media.metadata)
  if (metadata && metadata.playback !== 'none' && !byName.has('h264')) {
    sources.push({
      url: link(null),
      type: videoSourceType(media.mimeType, metadata.codecs),
      width: media.width,
      height: media.height,
      bitrate: metadata.bitrate,
      size: media.size,
      rendition: null,
    })
  }
  return sources
}
