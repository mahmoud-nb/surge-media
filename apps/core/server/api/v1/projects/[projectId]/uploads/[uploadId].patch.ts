import { defineApiHandler } from '../../../../../lib/api/context'
import { apiLinkExpiry, mediaEtag, toApiMedia } from '../../../../../lib/api/serializers'
import { apiMediaLocation, principalProvenance } from '../../../../../lib/api/writes'
import { mediaBaseUrl } from '../../../../../lib/media/urls'
import { patchUpload } from '../../../../../lib/uploads/append'
import { requireApiUpload, setUploadHeaders } from '../../../../../lib/uploads/http'

defineRouteMeta({
  openAPI: {
    'operationId': 'appendUpload',
    'tags': ['uploads'],
    'summary': 'Envoyer un morceau',
    'description': 'Octets bruts du fichier à partir de `Upload-Offset`, `chunkSize` au plus (64 Kio au moins, sauf le dernier). `204` : morceau rangé, `Upload-Offset` donne la suite. Avec le dernier morceau, `Upload-Complete: ?1` : la réponse est le média (`201`, ou `200` pour un remplacement). Le type est contrôlé dès les premiers octets. Coupure : ce qui est arrivé est gardé à partir de 64 Kio. `409 UPLOAD_OFFSET_MISMATCH` n\'est pas un échec : repartir de l\'`offset` de la réponse. Fichier complet mais `503` (`SERVER_BUSY`, stockage indisponible) : un `PATCH` vide au dernier décalage, avec `Upload-Complete: ?1`, relance la fin sans rien renvoyer. Un refus définitif (`415`, `422`…) ferme l\'envoi.',
    'x-scopes': ['media:upload', 'media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': [
      'INVALID_REQUEST',
      'UPLOAD_NOT_FOUND',
      'MEDIA_NOT_FOUND',
      'FOLDER_NOT_FOUND',
      'UPLOAD_OFFSET_MISMATCH',
      'UPLOAD_IN_PROGRESS',
      'SOURCE_REF_EXISTS',
      'VERSION_CONFLICT',
      'FILE_TOO_LARGE',
      'UNSUPPORTED_TYPE',
      'UNREADABLE_FILE',
      'DIMENSIONS_TOO_LARGE',
      'KIND_MISMATCH',
      'CHECKSUM_MISMATCH',
      'SERVER_BUSY',
      'UPLOAD_STORAGE_FULL',
      'PROJECT_NOT_FOUND',
      'PROJECT_ARCHIVED',
      'INSUFFICIENT_SCOPE',
    ],
    'parameters': [{ $ref: '#/components/parameters/uploadOffset' }, { $ref: '#/components/parameters/uploadComplete' }],
    'requestBody': { $ref: '#/components/requestBodies/UploadPiece' },
    'responses': {
      200: { $ref: '#/components/responses/Media' },
      201: { $ref: '#/components/responses/MediaCreated' },
      204: { $ref: '#/components/responses/UploadProgress' },
    },
    'x-i18n': {
      en: {
        summary: 'Send a piece',
        description: 'Raw bytes of the file from `Upload-Offset` on, `chunkSize` at most (64 KiB at least, except the last one). `204`: piece stored, `Upload-Offset` tells what comes next. With the last piece, `Upload-Complete: ?1`: the response is the media item (`201`, or `200` for a replacement). The type is checked from the first bytes. Interruption: what has arrived is kept from 64 KiB on. `409 UPLOAD_OFFSET_MISMATCH` is not a failure: resume from the `offset` of the response. File complete but `503` (`SERVER_BUSY`, storage unavailable): an empty `PATCH` at the last offset, with `Upload-Complete: ?1`, runs the completion again without sending anything twice. A final refusal (`415`, `422`…) closes the upload.',
      },
    },
  },
})

/**
 * PATCH /api/v1/projects/:projectId/uploads/:uploadId — morceau suivant (`application/partial-upload`), puis fin de
 * l'envoi : même réponse que l'envoi en une requête (201 Media + Location) ou que le remplacement (200 Media).
 */
export default defineApiHandler(async (event, principal) => {
  const { session } = await requireApiUpload(event, principal)
  const outcome = await patchUpload(event, session, { provenance: principalProvenance(principal), actor: requestActor(event) })
  setUploadHeaders(event, outcome.session)
  const { media } = outcome
  if (!media) {
    setResponseStatus(event, 204)
    return null
  }
  const expires = apiLinkExpiry()
  setResponseStatus(event, session.replaces ? 200 : 201)
  setResponseHeader(event, 'ETag', mediaEtag(media, expires, principal))
  if (!session.replaces) setResponseHeader(event, 'Location', apiMediaLocation(event, media)!)
  return toApiMedia(media, mediaBaseUrl(event), expires, principal)
})
