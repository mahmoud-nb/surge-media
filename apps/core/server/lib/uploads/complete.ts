import { randomUUID } from 'node:crypto'
import { API_ERRORS, type ApiErrorCode } from '#shared/utils/api'
import { UPLOAD_SESSION_TTL_MS } from '#shared/utils/uploads'
import type { WebhookActor } from '#shared/utils/webhooks'
import type { Prisma, UploadSession } from '../../generated/prisma/client'
import { log } from '../log'
import { createMedia, findMedia, type MediaProvenance, type MediaWithUploader, replaceMediaFile } from '../media/service'
import { type ReceivedUpload, temporaryCopy } from '../media/upload'
import { StorageFileMissing } from '../storage'
import { withSpan } from '../tracing'
import { errorCodeOf, isClosingError, isDiskFull, storageFullError, uploadError } from './errors'
import { closeUpload, discardPieces, findUpload, requestOf, sessionRules } from './sessions'
import { readPieces } from './staging'

/**
 * Fin d'un envoi reprenable (ER9 à ER12) : morceaux rassemblés dans un fichier temporaire, puis circuit d'envoi
 * habituel, inchangé (analyse, préparation, stockage, événements). Un seul processus à la fois, sous un bail
 * renouvelé : s'il meurt, un nouvel appel reprend la fin deux minutes plus tard. Le média a un identifiant réservé
 * depuis l'ouverture : une fin rejouée retrouve celui qui a déjà été créé, elle n'en crée pas un second.
 */

const LEASE_MS = 2 * 60_000
const RENEW_MS = 30_000

/** Auteur du média créé, ou du remplacement (webhooks). */
export interface CompletionContext {
  provenance: MediaProvenance
  actor: WebhookActor
}

/** Refus définitif déjà rendu : même code pour qui rappelle un envoi fermé (404 si son code n'est plus connu). */
export function recordedFailure(session: Pick<UploadSession, 'errorCode'>): Error {
  const code = session.errorCode
  return uploadError(code && Object.hasOwn(API_ERRORS, code) ? code as ApiErrorCode : 'UPLOAD_NOT_FOUND')
}

export async function completeUpload(session: UploadSession, context: CompletionContext): Promise<{ session: UploadSession, media: MediaWithUploader }> {
  const lockedBy = randomUUID()
  const prisma = await usePrisma()
  const now = new Date()
  const { count } = await prisma.uploadSession.updateMany({
    where: {
      id: session.id,
      offset: session.size,
      OR: [{ status: 'RECEIVING' }, { status: 'COMPLETING', OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] }],
    },
    data: { status: 'COMPLETING', lockedBy, leaseUntil: new Date(now.getTime() + LEASE_MS) },
  })
  if (count !== 1) return settledElsewhere(session)

  const held: Prisma.UploadSessionWhereInput = { id: session.id, status: 'COMPLETING', lockedBy }
  const renew = setInterval(() => {
    prisma.uploadSession.updateMany({ where: held, data: { leaseUntil: new Date(Date.now() + LEASE_MS) } })
      .catch((error: unknown) => log.warn('upload.session.lease_failed', { uploadId: session.id }, error))
  }, RENEW_MS)
  renew.unref()

  let media: MediaWithUploader
  try {
    media = await withSpan('media.complete_upload', { 'surgemedia.file.size': session.size }, () => produceMedia(session, context))
  }
  catch (error) {
    clearInterval(renew)
    const failure = describeFailure(error)
    if (isClosingError(failure)) {
      if (await closeUpload(session, errorCodeOf(failure), { lockedBy })) await discardPieces(session.id)
    }
    else {
      // Panne passagère : le fichier reçu est gardé, un `PATCH` vide relance la fin sans rien renvoyer.
      log.warn('upload.session.completion_failed', { uploadId: session.id, code: errorCodeOf(failure) ?? 'INTERNAL_ERROR' }, error)
      await prisma.uploadSession.updateMany({ where: held, data: { status: 'RECEIVING', lockedBy: null, leaseUntil: null } })
        // Base injoignable : le bail échoit de lui-même.
        .catch((cause: unknown) => log.warn('upload.session.lease_failed', { uploadId: session.id }, cause))
    }
    throw failure
  }
  clearInterval(renew)
  // Le média existe : l'envoi est terminé, même si un bail perdu l'a confié entre-temps à un autre processus.
  const expiresAt = new Date(Date.now() + UPLOAD_SESSION_TTL_MS)
  await prisma.uploadSession.updateMany({ where: { id: session.id }, data: { status: 'COMPLETED', lockedBy: null, leaseUntil: null, errorCode: null, expiresAt } })
  await discardPieces(session.id)
  return { session: { ...session, status: 'COMPLETED', lockedBy: null, leaseUntil: null, expiresAt }, media }
}

/** Fin déjà prise par une autre requête : terminée entre-temps (son résultat), en cours (409) ou fermée. */
async function settledElsewhere(session: UploadSession): Promise<{ session: UploadSession, media: MediaWithUploader }> {
  const current = await findUpload(session.id, { key: session.owner })
  if (current.status === 'FAILED') throw recordedFailure(current)
  const media = current.status === 'COMPLETED' ? await findMedia(current.mediaId) : null
  if (media) return { session: current, media }
  throw uploadError('UPLOAD_IN_PROGRESS', { retryAfter: 5 })
}

/** Erreur à rendre : morceau perdu (envoi à refaire), disque plein (à retenter), sinon l'erreur elle-même. */
function describeFailure(error: unknown): unknown {
  if (error instanceof StorageFileMissing) return uploadError('UPLOAD_NOT_FOUND', { detail: 'Some received pieces are no longer in the storage: start a new upload.' })
  return isDiskFull(error) ? storageFullError() : error
}

async function produceMedia(session: UploadSession, { provenance, actor }: CompletionContext): Promise<MediaWithUploader> {
  const replaced = await findMedia(session.mediaId)
  // Nouveau média déjà créé par une fin interrompue juste après : c'est le résultat.
  if (!session.replaces && replaced) return replaced
  // API v1 : un média en corbeille n'existe plus. L'administration reçoit le refus du remplacement (IN_TRASH).
  if (session.replaces && (!replaced || (session.tokenId && replaced.deletedAt))) throw uploadError('MEDIA_NOT_FOUND')

  const request = requestOf(session)
  const { acceptedTypes, maxSizeFor } = await sessionRules(request)
  const upload = await assemble(session)
  try {
    if (upload.size !== session.size || (session.checksum && session.checksum !== upload.checksum)) throw uploadError('CHECKSUM_MISMATCH')
    if (replaced) return await replaceMediaFile(replaced, upload, { acceptedTypes, maxSizeFor }, actor)
    const space = spaceFor(session.projectId)
    const tagIds = await remainingTags(request.tagIds)
    try {
      return await createMedia(space, upload, request.input, { ...provenance, sourceRef: request.sourceRef }, { acceptedTypes, maxSizeFor, tagIds, id: session.mediaId })
    }
    catch (error) {
      const created = isUniqueViolation(error) ? await findMedia(session.mediaId) : null
      if (created) return created
      throw error
    }
  }
  finally {
    await upload.cleanup()
  }
}

/** Fichier entier, présenté comme un fichier reçu ; empreinte calculée pendant la copie. */
async function assemble(session: UploadSession): Promise<ReceivedUpload> {
  const prisma = await usePrisma()
  const pieces = await prisma.uploadPiece.findMany({ where: { sessionId: session.id }, orderBy: { offset: 'asc' }, select: { storageKey: true } })
  return temporaryCopy(readPieces(pieces.map(piece => piece.storageKey)), session.filename)
}

/** Étiquettes vérifiées à l'ouverture, moins celles supprimées depuis (un envoi peut durer un jour). */
async function remainingTags(ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const prisma = await usePrisma()
  const found = await prisma.tag.findMany({ where: { id: { in: [...ids] } }, select: { id: true } })
  return found.map(tag => tag.id)
}
