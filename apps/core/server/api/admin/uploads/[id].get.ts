import { requireAdminUpload, setUploadHeaders, toAdminUploadView } from '../../../lib/uploads/http'

/** GET /api/admin/uploads/:id — où en est un envoi reprenable du compte connecté (404 s'il est expiré ou à un autre). */
export default defineEventHandler(async (event) => {
  const session = await requireAdminUpload(event)
  setUploadHeaders(event, session)
  return toAdminUploadView(session)
})
