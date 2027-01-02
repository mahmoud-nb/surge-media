import type { H3Event } from 'h3'
import type { ApiUploadSession } from '#shared/schemas/api'
import { API_ERRORS } from '#shared/utils/api'
import { formatUploadLimit } from '#shared/utils/uploads'
import type { UploadSession } from '../../generated/prisma/client'
import { type ApiPrincipal, type ApiProjectAccess, requireApiProject } from '../api/context'
import { apiProblem } from '../api/problem'
import { uploadError } from './errors'
import { findUpload, principalUploadOwner, uploadStatus, userUploadOwner } from './sessions'

/** En-têtes d'un envoi reprenable : où il en est, ce qu'il accepte encore. Jamais gardés par un cache. */
export function setUploadHeaders(event: H3Event, session: UploadSession, now = Date.now()): void {
  setResponseHeaders(event, {
    'Upload-Offset': String(session.offset),
    'Upload-Complete': session.status === 'COMPLETED' ? '?1' : '?0',
    'Upload-Limit': formatUploadLimit({ chunkSize: session.chunkSize, maxAge: (session.expiresAt.getTime() - now) / 1000 }),
    'Cache-Control': 'no-store',
  })
}

/** Représentation commune d'un envoi (API v1 et administration). */
export function toUploadView(session: UploadSession, now = new Date()): ApiUploadSession {
  const status = uploadStatus(session, now)
  const { errorCode } = session
  return {
    id: session.id,
    status,
    filename: session.filename,
    size: session.size,
    offset: session.offset,
    chunkSize: session.chunkSize,
    // L'identifiant réservé d'un nouveau média ne désigne rien tant que l'envoi n'est pas terminé.
    mediaId: session.replaces || status === 'completed' ? session.mediaId : null,
    error: status === 'failed' ? (errorCode && Object.hasOwn(API_ERRORS, errorCode) ? errorCode : 'UPLOAD_NOT_FOUND') : null,
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  }
}

/** Envoi interrompu, tel que listé à son auteur dans l'administration : de quoi reconnaître le fichier choisi à nouveau. */
export function toAdminUploadView(session: UploadSession, now = new Date()) {
  return { ...toUploadView(session, now), projectId: session.projectId, lastModified: session.lastModified?.getTime() ?? null, replaces: session.replaces }
}

/** Envoi d'un appelant de l'API v1, dans ce projet, avec la portée que demande sa fin (création ou remplacement). */
export async function requireApiUpload(event: H3Event, principal: ApiPrincipal): Promise<{ access: ApiProjectAccess, session: UploadSession }> {
  const access = await requireApiProject(event, principal, ['media:upload', 'media:write'])
  const session = await findUpload(getRouterParam(event, 'uploadId') ?? '', principalUploadOwner(principal))
  if (session.projectId !== access.project.id) throw uploadError('UPLOAD_NOT_FOUND')
  requireUploadScope(access, session.replaces)
  return { access, session }
}

export function requireUploadScope(access: ApiProjectAccess, replaces: boolean): void {
  const scope = replaces ? 'media:write' : 'media:upload'
  if (!access.scopes.includes(scope)) throw apiProblem('INSUFFICIENT_SCOPE', `This credential lacks the ${scope} scope in this project.`)
}

/** Envoi du compte connecté, dans un espace où il garde le droit d'envoyer (ou de modifier, pour un remplacement). */
export async function requireAdminUpload(event: H3Event): Promise<UploadSession> {
  const session = await requireOwnUpload(event)
  await requireSpaceAccess(event, spaceFor(session.projectId), session.replaces ? 'media:write' : 'media:upload')
  return session
}

/** Envoi du compte connecté, quels que soient ses droits actuels : il peut toujours l'abandonner. */
export async function requireOwnUpload(event: H3Event): Promise<UploadSession> {
  const user = await requireAuth(event)
  return findUpload(getRouterParam(event, 'id') ?? '', userUploadOwner(user.id))
}
