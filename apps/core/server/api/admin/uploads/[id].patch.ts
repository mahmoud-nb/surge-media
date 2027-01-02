import { toMediaDetail } from '../../../lib/media/service'
import { patchUpload } from '../../../lib/uploads/append'
import { requireAdminUpload, setUploadHeaders } from '../../../lib/uploads/http'

/**
 * PATCH /api/admin/uploads/:id — morceau suivant d'un envoi reprenable : octets bruts (`application/partial-upload`),
 * `Upload-Offset` = octets déjà reçus, `Upload-Complete: ?1` avec le dernier (ou seul, corps vide, pour relancer la fin).
 * 204 tant que l'envoi n'est pas terminé, puis 201 `{ media }` (200 pour un remplacement).
 * 404 UPLOAD_NOT_FOUND · 409 UPLOAD_OFFSET_MISMATCH (`data.offset`) / UPLOAD_IN_PROGRESS · 503 UPLOAD_STORAGE_FULL, et
 * les refus d'un envoi en une requête (413, 415, 422, 503 SERVER_BUSY).
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminUpload(event)
  const user = await requireAuth(event)
  const outcome = await patchUpload(event, session, { provenance: { userId: user.id }, actor: requestActor(event) })
  setUploadHeaders(event, outcome.session)
  if (!outcome.media) {
    setResponseStatus(event, 204)
    return null
  }
  setResponseStatus(event, session.replaces ? 200 : 201)
  return { media: toMediaDetail(outcome.media, await sessionTagViewer(event)) }
})
