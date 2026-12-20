import { defineApiHandler, requireApiProject, requireUploadAllowance } from '../../../../../../lib/api/context'
import { apiProblem } from '../../../../../../lib/api/problem'
import { findApiMedia } from '../../../../../../lib/api/queries'
import { apiLinkExpiry, mediaEtag, toApiMedia } from '../../../../../../lib/api/serializers'
import { canSetOwnPoster } from '../../../../../../lib/api/writes'
import { uploadRules } from '../../../../../../lib/media/limits'
import { POSTER_KINDS, POSTER_TYPES, posterTimeField, setMediaPoster } from '../../../../../../lib/media/service'
import { receiveUpload } from '../../../../../../lib/media/upload'
import { mediaBaseUrl } from '../../../../../../lib/media/urls'

defineRouteMeta({
  openAPI: {
    'operationId': 'setMediaPoster',
    'tags': ['media'],
    'summary': 'Définir l\'image d\'affiche d\'une vidéo ou d\'un son',
    'description': 'Image (JPEG, PNG, WebP, AVIF, GIF) normalisée en JPEG (orientation appliquée, 3840 px au plus, métadonnées retirées), puis source de `poster`, `previewUrl` et `urlTemplate`. Son : pochette du média (une pochette intégrée au fichier envoyé le devient déjà s\'il n\'en a pas). Champ `time` facultatif : instant de la vidéo représenté (image capturée dans un navigateur, par exemple) ; ignoré pour un son. Première affiche : même version ; nouvelle affiche : version incrémentée, donc nouvelles URL (les anciennes redirigent). Avec un jeton délégué : ne compte pas dans `maxFiles` et n\'est pas soumise à `types` ; la portée `media:upload` suffit pour la première affiche d\'une vidéo envoyée pour le même sujet depuis moins d\'une heure (image capturée dans le navigateur pendant l\'envoi).',
    'x-scopes': ['media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': [
      'MULTIPART_REQUIRED',
      'NO_FILE',
      'INVALID_REQUEST',
      'MEDIA_NOT_FOUND',
      'VERSION_CONFLICT',
      'FILE_TOO_LARGE',
      'UNSUPPORTED_TYPE',
      'UNREADABLE_FILE',
      'DIMENSIONS_TOO_LARGE',
      'KIND_MISMATCH',
      'SERVER_BUSY',
      'PROJECT_NOT_FOUND',
      'PROJECT_ARCHIVED',
      'INSUFFICIENT_SCOPE',
    ],
    'requestBody': { $ref: '#/components/requestBodies/PosterUpload' },
    'responses': { 200: { $ref: '#/components/responses/Media' } },
    'x-i18n': {
      en: {
        summary: 'Set the poster image of a video or audio file',
        description: 'Image (JPEG, PNG, WebP, AVIF, GIF) normalised to JPEG (orientation applied, 3840 px at most, metadata removed), then source of `poster`, `previewUrl` and `urlTemplate`. Audio: cover art of the media item (cover art embedded in the uploaded file already becomes it when there is none). Optional `time` field: moment of the video shown (frame captured in a browser, for example); ignored for audio. First poster: same version; new poster: version incremented, hence new URLs (old ones redirect). With a delegated token: not counted in `maxFiles` and not subject to `types`; the `media:upload` scope is enough for the first poster of a video uploaded for the same subject less than an hour ago (frame captured in the browser during the upload).',
      },
    },
  },
})

/**
 * PUT /api/v1/projects/:projectId/media/:mediaId/poster — multipart `file` (image) et `time` facultatif :
 * image d'affiche d'une vidéo ou pochette d'un son (portée media:write ; débit des envois ; jeton délégué : hors quota de
 * fichiers et de types, et media:upload suffit pour la première affiche d'une vidéo qu'il vient d'envoyer,
 * architecture phase E, ED31). → Media · 404 MEDIA_NOT_FOUND · 409 VERSION_CONFLICT · 415 · 422 KIND_MISMATCH.
 */
export default defineApiHandler(async (event, principal) => {
  // media:upload seul : jeton délégué, pour la première affiche d'une vidéo qu'il vient d'envoyer.
  const { project, scopes } = await requireApiProject(event, principal, principal.delegated ? ['media:write', 'media:upload'] : 'media:write')
  const media = await findApiMedia(project.id, getRouterParam(event, 'mediaId') ?? '', false)
  if (!media) throw apiProblem('MEDIA_NOT_FOUND')
  if (!POSTER_KINDS.includes(media.kind)) throw apiProblem('KIND_MISMATCH', 'Only videos and audio files have a poster image.')
  if (!scopes.includes('media:write') && !canSetOwnPoster(principal.delegated, media)) {
    throw apiProblem('INSUFFICIENT_SCOPE', 'This credential lacks the media:write scope in this project (media:upload only sets the first poster of a video it uploaded less than an hour ago).')
  }
  requireUploadAllowance(event, principal)

  const upload = await receiveUpload(event, uploadRules(POSTER_TYPES))
  try {
    const updated = await setMediaPoster(media, upload, media.kind === 'VIDEO' ? posterTimeField(upload.fields.time, media.duration) : null, requestActor(event))
    const expires = apiLinkExpiry()
    setResponseHeader(event, 'ETag', mediaEtag(updated, expires))
    return toApiMedia(updated, mediaBaseUrl(event), expires, principal)
  }
  finally {
    await upload.cleanup()
  }
})
