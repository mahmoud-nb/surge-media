import { requireOwnUpload } from '../../../lib/uploads/http'
import { cancelUpload } from '../../../lib/uploads/sessions'

/** DELETE /api/admin/uploads/:id — abandonne un envoi reprenable et supprime ses morceaux ; 409 UPLOAD_IN_PROGRESS pendant sa fin. */
export default defineEventHandler(async (event) => {
  await cancelUpload(await requireOwnUpload(event))
  setResponseStatus(event, 204)
  return null
})
