import { useAudioPreparation } from '../../../lib/media/handlers/audio'
import { useVideoPreparation } from '../../../lib/media/handlers/video'
import { useUploadSizes } from '../../../lib/media/limits'
import { useVideoProcessingSettings } from '../../../lib/video-processing/settings'
import { videoProcessingActive } from '../../../lib/video-processing/status'

/**
 * GET /api/admin/config/media — règles d'envoi pour l'interface (validation immédiate côté
 * navigateur, textes d'aide). Le serveur reste seul juge (contrôles de POST /api/admin/media).
 * `maxUploadSizes` : limite par genre ; `maxUploadSize` : la plus grande (compatibilité).
 * `videoPreparation` : opérations faites sur les MP4/MOV à l'envoi (NUXT_MEDIA_VIDEO_PREPARE).
 * `audioPreparation` : retrait des métadonnées des sons à l'envoi, pochette reprise (NUXT_MEDIA_AUDIO_PREPARE).
 * `acceptedTypes` : types acceptés en ce moment (vidéos MKV, AVI… et sons AIFF, WMA… en plus quand le traitement
 * est actif).
 * `videoProcessing` (phase D3) : mode, traitement actif, extensions des formats convertis après l'envoi
 * (`convertedTypes` : vidéos, `convertedAudioTypes` : sons ; texte d'aide de l'envoi, acceptées seulement quand
 * `active`), production du rendu H.264 (NUXT_VIDEO_RENDITION) et du rendu AAC (NUXT_AUDIO_RENDITION), durée
 * maximale d'une vidéo traitée (s) : la fiche n'annonce une version compatible « en
 * préparation » que si la tâche doit la produire.
 */
export default defineEventHandler(async (event) => {
  await requireAuth(event)
  const maxUploadSizes = useUploadSizes()
  const active = await videoProcessingActive()
  const acceptedTypes = active
    ? {
        ...ACCEPTED_MEDIA_TYPES,
        VIDEO: { ...ACCEPTED_MEDIA_TYPES.VIDEO, ...CONVERTED_VIDEO_TYPES },
        AUDIO: { ...ACCEPTED_MEDIA_TYPES.AUDIO, ...CONVERTED_AUDIO_TYPES },
      }
    : ACCEPTED_MEDIA_TYPES
  const settings = useVideoProcessingSettings()
  return {
    maxUploadSize: Math.max(...Object.values(maxUploadSizes)),
    maxUploadSizes,
    acceptedTypes,
    signedUrlDurations: SIGNED_URL_DURATIONS,
    videoPreparation: VIDEO_PREPARATIONS.filter(operation => useVideoPreparation()[operation]),
    audioPreparation: useAudioPreparation().metadata,
    videoProcessing: {
      mode: settings.mode,
      active,
      convertedTypes: [...new Set(Object.values(CONVERTED_VIDEO_TYPES))],
      convertedAudioTypes: Object.values(CONVERTED_AUDIO_TYPES),
      rendition: settings.rendition,
      audioRendition: settings.audioRendition,
      maxDuration: settings.maxDuration,
    },
  }
})
