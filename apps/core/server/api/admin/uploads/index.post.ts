import { spaceQuerySchema } from '#shared/schemas/media'
import { uploadOpenSchema } from '#shared/schemas/uploads'
import { requireFolderInSpace } from '../../../lib/folders/service'
import { findMedia } from '../../../lib/media/service'
import { sanitizeFilename } from '../../../lib/media/upload'
import { setUploadHeaders, toAdminUploadView } from '../../../lib/uploads/http'
import { openUpload, userUploadOwner } from '../../../lib/uploads/sessions'

/**
 * POST /api/admin/uploads?project= — ouvre un envoi reprenable (JSON : `filename`, `size`, `lastModified`, `checksum`,
 * champs du média) ; `mediaId` remplace le fichier de ce média (portée media:write), sinon un nouveau média est créé
 * dans le projet ou la bibliothèque (portée media:upload). 201 + envoi : le fichier suit par `PATCH /api/admin/uploads/:id`.
 * 404 FOLDER_NOT_FOUND · 413 FILE_TOO_LARGE · 415 UNSUPPORTED_TYPE · 429 TOO_MANY_UPLOADS / DEMO_QUOTA · 503 UPLOAD_STORAGE_FULL.
 */
export default defineEventHandler(async (event) => {
  const { project } = await getValidatedQuery(event, value => spaceQuerySchema.parse(value))
  const user = await requireAuth(event)
  // Droit d'envoyer vérifié avant de lire le corps ; le remplacement a le sien, sur le média visé.
  const access = await resolveSpaceAccess(user, spaceFor(project))
  const { filename, size, lastModified, checksum, mediaId, ...input } = await readValidatedBody(event, body => uploadOpenSchema.parse(body))

  const replaced = mediaId ? (await requireMediaAccess(event, () => findMedia(mediaId), 'media:write')).media : undefined
  if (replaced?.deletedAt) throw createError({ statusCode: 409, statusMessage: 'IN_TRASH', data: { code: 'IN_TRASH' } })
  if (!replaced) {
    if (!access) throw createError({ statusCode: 404, statusMessage: 'Project not found' })
    assertScope(access, 'media:upload')
    if (input.folderId) await requireFolderInSpace(access.space, input.folderId)
  }

  const session = await openUpload({
    projectId: replaced ? replaced.projectId : project ?? null,
    owner: userUploadOwner(user.id),
    filename: sanitizeFilename(filename),
    size,
    checksum,
    lastModified: lastModified === undefined ? null : new Date(lastModified),
    request: { input: replaced ? {} : input, tagIds: [], sourceRef: null, types: null, maxSize: null },
    replaced,
  })
  setResponseStatus(event, 201)
  setUploadHeaders(event, session)
  return toAdminUploadView(session)
})
