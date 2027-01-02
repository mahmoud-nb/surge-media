import { defineApiHandler } from '../../../../../lib/api/context'
import { requireApiUpload, setUploadHeaders, toUploadView } from '../../../../../lib/uploads/http'

defineRouteMeta({
  openAPI: {
    'operationId': 'getUpload',
    'tags': ['uploads'],
    'summary': 'Où en est un envoi',
    'description': 'À lire après toute coupure : `offset` dit d\'où repartir. Après le dernier octet, `status` passe de `completing` à `completed` (`mediaId` : le média) ou à `failed` (`error`) : une réponse perdue ne crée donc jamais de doublon. Visible de son auteur seulement, jusqu\'à 24 h après la fin.',
    'x-scopes': ['media:upload', 'media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': ['UPLOAD_NOT_FOUND', 'PROJECT_NOT_FOUND', 'PROJECT_ARCHIVED', 'INSUFFICIENT_SCOPE'],
    'responses': { 200: { $ref: '#/components/responses/UploadSession' } },
    'x-i18n': {
      en: {
        summary: 'Progress of an upload',
        description: 'To be read after any interruption: `offset` tells where to resume. After the last byte, `status` goes from `completing` to `completed` (`mediaId`: the media item) or to `failed` (`error`): a lost response therefore never creates a duplicate. Visible to its author only, until 24 h after its end.',
      },
    },
  },
})

/** GET /api/v1/projects/:projectId/uploads/:uploadId — état d'un envoi reprenable de l'appelant (404 UPLOAD_NOT_FOUND sinon). */
export default defineApiHandler(async (event, principal) => {
  const { session } = await requireApiUpload(event, principal)
  setUploadHeaders(event, session)
  return toUploadView(session)
})
