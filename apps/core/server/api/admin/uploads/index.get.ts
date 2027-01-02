import { toAdminUploadView } from '../../../lib/uploads/http'
import { listOpenUploads, userUploadOwner } from '../../../lib/uploads/sessions'

/** GET /api/admin/uploads — envois reprenables ouverts du compte connecté, tous espaces confondus, le plus récent d'abord. */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const sessions = await listOpenUploads(userUploadOwner(user.id))
  return { items: sessions.map(session => toAdminUploadView(session)) }
})
