import { defineApiHandler } from '../../../../../lib/api/context'
import { requireApiUpload, setUploadHeaders } from '../../../../../lib/uploads/http'

defineRouteMeta({
  openAPI: {
    'operationId': 'headUpload',
    'tags': ['uploads'],
    'summary': 'Octets reçus',
    'description': 'Comme la lecture, sans corps : `Upload-Offset` donne le nombre d\'octets reçus, `Upload-Complete` vaut `?1` une fois le média créé.',
    'x-scopes': ['media:upload', 'media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': ['UPLOAD_NOT_FOUND', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE'],
    'responses': { 204: { $ref: '#/components/responses/UploadProgress' } },
    'x-i18n': {
      en: {
        summary: 'Received bytes',
        description: 'Same as reading the upload, without a body: `Upload-Offset` gives the number of received bytes, `Upload-Complete` is `?1` once the media item exists.',
      },
    },
  },
})

/** HEAD /api/v1/projects/:projectId/uploads/:uploadId — décalage d'un envoi reprenable, dans les en-têtes. */
export default defineApiHandler(async (event, principal) => {
  const { session } = await requireApiUpload(event, principal)
  setUploadHeaders(event, session)
  setResponseStatus(event, 204)
  return null
})
