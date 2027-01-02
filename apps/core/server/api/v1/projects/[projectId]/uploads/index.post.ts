import { apiUploadCreateSchema } from '#shared/schemas/api'
import { API_TAG_VIEWER } from '#shared/utils/tags'
import { releaseDelegatedUpload, reserveDelegatedUpload } from '../../../../../lib/access/delegated'
import { defineApiHandler, readApiBody, requireApiProject, requireUploadAllowance } from '../../../../../lib/api/context'
import { apiBaseUrl, apiProblem } from '../../../../../lib/api/problem'
import { findApiMedia } from '../../../../../lib/api/queries'
import { seesSourceRef } from '../../../../../lib/api/serializers'
import { toMetadataInput, withinReach } from '../../../../../lib/api/writes'
import { requireFolderInSpace } from '../../../../../lib/folders/service'
import { mediaError } from '../../../../../lib/media/errors'
import { findMediaBySourceRef } from '../../../../../lib/media/service'
import { sanitizeFilename } from '../../../../../lib/media/upload'
import { resolveTagSlugs, resolveTags } from '../../../../../lib/tags/service'
import { requireUploadScope, setUploadHeaders, toUploadView } from '../../../../../lib/uploads/http'
import { openUpload, principalUploadOwner } from '../../../../../lib/uploads/sessions'

defineRouteMeta({
  openAPI: {
    'operationId': 'createUpload',
    'tags': ['uploads'],
    'summary': 'Ouvrir un envoi reprenable',
    'description': 'Annonce un fichier (`filename`, `size`) et les champs du média, les mêmes que ceux de l\'envoi en une requête ; `mediaId` remplace le fichier d\'un média (portée `media:write` au lieu de `media:upload`). La réponse donne l\'identifiant de l\'envoi et la taille maximale d\'un morceau (`chunkSize`) ; le fichier suit par `PATCH`. Dossier, étiquettes, `sourceRef`, taille et contraintes d\'un jeton délégué sont contrôlés dès maintenant, puis figés : un jeton renouvelé pour le même sujet continue l\'envoi. Un envoi sans nouvelle donnée pendant 24 h est oublié ; 20 envois ouverts au plus par sujet, 100 par identifiant.',
    'x-scopes': ['media:upload', 'media:write'],
    'x-credentials': ['secret', 'personal', 'delegated'],
    'x-errors': [
      'INVALID_REQUEST',
      'UPLOAD_LIMIT_REACHED',
      'CREDENTIAL_NOT_ALLOWED',
      'FOLDER_NOT_FOUND',
      'TAG_NOT_FOUND',
      'MEDIA_NOT_FOUND',
      'SOURCE_REF_EXISTS',
      'FILE_TOO_LARGE',
      'UNSUPPORTED_TYPE',
      'TOO_MANY_UPLOADS',
      'UPLOAD_STORAGE_FULL',
      'PROJECT_NOT_FOUND',
      'PROJECT_ARCHIVED',
      'INSUFFICIENT_SCOPE',
    ],
    'requestBody': { $ref: '#/components/requestBodies/UploadCreate' },
    'responses': { 201: { $ref: '#/components/responses/UploadCreated' } },
    'x-i18n': {
      en: {
        summary: 'Open a resumable upload',
        description: 'Announces a file (`filename`, `size`) and the fields of the media item, the same as those of a single-request upload; `mediaId` replaces the file of a media item (`media:write` scope instead of `media:upload`). The response gives the upload id and the maximum size of a piece (`chunkSize`); the file follows through `PATCH`. Folder, tags, `sourceRef`, size and the constraints of a delegated token are checked right away, then frozen: a token renewed for the same subject carries on with the upload. An upload without new data for 24 h is forgotten; 20 open uploads at most per subject, 100 per credential.',
      },
    },
  },
})

/**
 * POST /api/v1/projects/:projectId/uploads — ouvre un envoi reprenable (.claude/architecture-resumable-uploads.md).
 * Portée media:upload, ou media:write avec `mediaId` (remplacement). Compte dans le débit des envois ; la place d'un
 * jeton délégué limité (`maxFiles`) est réservée ici, rendue si l'envoi échoue, expire ou est annulé. → 201 + Location.
 */
export default defineApiHandler(async (event, principal) => {
  const access = await requireApiProject(event, principal, ['media:upload', 'media:write'])
  requireUploadAllowance(event, principal)
  const { filename, size, checksum, mediaId, tags, sourceRef = null, ...fields } = await readApiBody(event, apiUploadCreateSchema)
  requireUploadScope(access, mediaId !== undefined)
  // Un navigateur ne pose pas de référence d'origine : il pourrait sonder celles du projet (409).
  if (sourceRef && !seesSourceRef(principal)) throw apiProblem('CREDENTIAL_NOT_ALLOWED', 'sourceRef requires a secret key or a personal token.')

  const { project, reach } = access
  const space = { type: 'project', id: project.id } as const
  const grant = principal.delegated
  const replaced = mediaId === undefined ? undefined : await findApiMedia(access, mediaId)
  if (replaced === null) throw apiProblem('MEDIA_NOT_FOUND')

  const input = replaced ? {} : withinReach(toMetadataInput(fields, grant?.upload), reach, true)
  if (input.folderId) await requireFolderInSpace(space, input.folderId)
  const tagIds = tags ? await resolveTagSlugs(project.id, tags, API_TAG_VIEWER, true) : []
  await resolveTags(project.id, tagIds, API_TAG_VIEWER)
  const existing = sourceRef ? await findMediaBySourceRef(space, sourceRef) : null
  if (existing) throw mediaError(409, 'SOURCE_REF_EXISTS', { mediaId: existing.id })

  if (grant && !(await reserveDelegatedUpload(grant))) {
    throw apiProblem('UPLOAD_LIMIT_REACHED', `This delegated token can send at most ${grant.upload?.maxFiles} files.`)
  }
  let session
  try {
    session = await openUpload({
      projectId: project.id,
      owner: principalUploadOwner(principal),
      filename: sanitizeFilename(filename),
      size,
      checksum,
      request: { input, tagIds, sourceRef, types: grant?.upload?.types ?? null, maxSize: grant?.upload?.maxSize ?? null },
      replaced,
    })
  }
  catch (error) {
    if (grant) await releaseDelegatedUpload(grant)
    throw error
  }

  setResponseStatus(event, 201)
  setUploadHeaders(event, session)
  setResponseHeader(event, 'Location', `${apiBaseUrl(event)}/projects/${project.id}/uploads/${session.id}`)
  return toUploadView(session)
})
