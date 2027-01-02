import { defineApiHandler } from '../../../../../lib/api/context'
import { requireApiUpload } from '../../../../../lib/uploads/http'
import { cancelUpload } from '../../../../../lib/uploads/sessions'

defineRouteMeta({
  openAPI: {
    'operationId': 'cancelUpload',
    'tags': ['uploads'],
    'summary': 'Annuler un envoi',
    'description': 'Supprime les octets reçus et rend l\'envoi réservé d\'un jeton délégué. Un envoi terminé est seulement oublié : son média reste.',
    'x-scopes': ['media:upload', 'media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': ['UPLOAD_NOT_FOUND', 'UPLOAD_IN_PROGRESS', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE'],
    'responses': { 204: { $ref: '#/components/responses/NoContent' } },
    'x-i18n': {
      en: {
        summary: 'Cancel an upload',
        description: 'Deletes the received bytes and gives back the upload reserved by a delegated token. A completed upload is only forgotten: its media item stays.',
      },
    },
  },
})

/** DELETE /api/v1/projects/:projectId/uploads/:uploadId — annule un envoi reprenable. → 204 · 409 UPLOAD_IN_PROGRESS pendant sa fin. */
export default defineApiHandler(async (event, principal) => {
  const { session } = await requireApiUpload(event, principal)
  await cancelUpload(session)
  setResponseStatus(event, 204)
  return null
})
