import { CONVERTED_MIME_TYPES } from '#shared/utils/media'
import { useAudioPreparation } from '../../../../lib/media/handlers/audio'
import { useVideoPreparation } from '../../../../lib/media/handlers/video'
import { findMedia, prepareStoredMedia, toMediaDetail } from '../../../../lib/media/service'

/**
 * POST /api/admin/media/:id/prepare — « Optimiser » une vidéo ou un son déjà stocké (envoyé avant la
 * préparation, ou réglage changé depuis). Vidéo MP4/MOV : index placé en tête et métadonnées d'origine
 * retirées, selon NUXT_MEDIA_VIDEO_PREPARE (architecture phase D, § 18.6). Son : métadonnées descriptives
 * retirées, pochette reprise comme affiche s'il n'en a pas, selon NUXT_MEDIA_AUDIO_PREPARE
 * (architecture-audio.md § 7.5). Mêmes droits que le remplacement du fichier (portée media:write). Fichier
 * modifié : nouvelle version (anciennes URL redirigées) ; rien à faire : même version, média marqué comme
 * examiné. 400 si ce n'est ni une vidéo MP4/MOV ni un son lu tel quel, ou si la préparation est désactivée ;
 * 409 IN_TRASH, VERSION_CONFLICT.
 */
export default defineEventHandler(async (event) => {
  const { media } = await requireMediaAccess(event, () => findMedia(getRouterParam(event, 'id') ?? ''), 'media:write')
  // Format converti (AIFF, WMA…) : jamais préparé, seul son rendu est lu.
  if (media.kind === 'AUDIO' && !CONVERTED_MIME_TYPES.includes(media.mimeType)) {
    if (!useAudioPreparation().metadata) {
      throw createError({ statusCode: 400, statusMessage: 'Audio preparation is disabled on this server (NUXT_MEDIA_AUDIO_PREPARE).' })
    }
  }
  else {
    if (media.kind !== 'VIDEO' || !['video/mp4', 'video/quicktime'].includes(media.mimeType)) {
      throw createError({ statusCode: 400, statusMessage: 'Only MP4 and MOV videos and audio files can be prepared.' })
    }
    const options = useVideoPreparation()
    if (!options.faststart && !options.metadata) {
      throw createError({ statusCode: 400, statusMessage: 'Video preparation is disabled on this server (NUXT_MEDIA_VIDEO_PREPARE).' })
    }
  }
  return { media: toMediaDetail(await prepareStoredMedia(media, requestActor(event)), await sessionTagViewer(event)) }
})
