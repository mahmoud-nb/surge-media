import { mediaError } from '../../../../lib/media/errors'
import { uploadRules } from '../../../../lib/media/limits'
import { findMedia, POSTER_KINDS, POSTER_TYPES, posterTimeField, setMediaPoster, toMediaDetail } from '../../../../lib/media/service'
import { receiveUpload } from '../../../../lib/media/upload'

/**
 * PUT /api/admin/media/:id/poster — multipart/form-data `file` (image JPEG, PNG, WebP, AVIF ou GIF) et
 * `time` facultatif (instant capturé, en secondes ; ignoré pour un son) : image d'affiche d'une vidéo
 * (architecture phase D, § 19) ou pochette d'un son (A1-2). Normalisée en JPEG, elle devient la source de
 * l'aperçu et des dérivés du média. Première
 * affiche : même version ; nouvelle affiche : nouvelle version. Mêmes droits que la modification du média
 * (portée media:write). 415 si ce n'est pas une image, 422 KIND_MISMATCH si le média n'est ni une vidéo ni un son,
 * 409 IN_TRASH, VERSION_CONFLICT, 503 SERVER_BUSY.
 */
export default defineEventHandler(async (event) => {
  const { media } = await requireMediaAccess(event, () => findMedia(getRouterParam(event, 'id') ?? ''), 'media:write')
  if (!POSTER_KINDS.includes(media.kind)) throw mediaError(422, 'KIND_MISMATCH', { detail: 'Only videos and audio files have a poster image.' })
  const upload = await receiveUpload(event, uploadRules(POSTER_TYPES))
  try {
    const time = media.kind === 'VIDEO' ? posterTimeField(upload.fields.time, media.duration) : null
    return { media: toMediaDetail(await setMediaPoster(media, upload, time, requestActor(event)), await sessionTagViewer(event)) }
  }
  finally {
    await upload.cleanup()
  }
})
