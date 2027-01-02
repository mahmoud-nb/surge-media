import { PARTIAL_UPLOAD_TYPE, parseUploadComplete, parseUploadOffset, UPLOAD_PIECE_MIN, UPLOAD_SESSION_TTL_MS } from '#shared/utils/uploads'
import type { H3Event } from 'h3'
import type { UploadSession } from '../../generated/prisma/client'
import { demoUploadGuard } from '../demo/quota'
import { log } from '../log'
import { type MediaWithUploader, findMedia } from '../media/service'
import { uploadSizeLimit } from '../media/upload'
import { JOB_TRANSACTION } from '../video-processing/jobs'
import { completeUpload, type CompletionContext, recordedFailure } from './complete'
import { errorCodeOf, invalidPiece, isClosingError, isDiskFull, storageFullError, uploadError } from './errors'
import { discardPiece, receivePiece, type ReceivedPiece } from './receive'
import { closeUpload, discardPieces, findUpload, isCompleting, requestOf, requireStagingRoom, sessionRules } from './sessions'
import { deletePiece, pieceKey, storePiece } from './staging'

/** Suite d'un `PATCH` : envoi encore ouvert, ou terminé avec son média. */
export type PatchOutcome = { session: UploadSession, media: MediaWithUploader | null }

/**
 * `PATCH` d'un envoi reprenable, commun à l'administration et à l'API v1 : contrôles sans lire le corps, morceau reçu
 * dans un fichier temporaire, rangé, puis décalage avancé ; fin d'envoi quand `Upload-Complete: ?1` arrive avec le
 * dernier octet, ou seul (corps vide au dernier décalage) pour relancer une fin qui n'a pas abouti.
 */
export async function patchUpload(event: H3Event, session: UploadSession, context: CompletionContext): Promise<PatchOutcome> {
  const headers = event.node.req.headers
  const length = Number(headers['content-length'])
  const declared = headers['transfer-encoding'] ? null : Number.isFinite(length) ? length : 0
  /** Refus avant lecture : le corps est vidangé, l'envoi garde son décalage. */
  const refuse = async (error: Error) => {
    if (declared !== 0) await discardPiece(event)
    return error
  }

  const offset = parseUploadOffset(getRequestHeader(event, 'upload-offset'))
  const complete = parseUploadComplete(getRequestHeader(event, 'upload-complete'))
  if (offset === null) throw await refuse(invalidPiece('The Upload-Offset header is required (number of bytes already received).'))
  if (complete === null) throw await refuse(invalidPiece('Upload-Complete must be ?1 (last piece) or ?0.'))
  if (session.status === 'FAILED') throw await refuse(recordedFailure(session))
  if (session.status === 'COMPLETED') {
    // Réponse perdue : le même dernier appel rend le même média.
    if (offset !== session.size || declared !== 0) throw await refuse(offsetMismatch(event, session.size))
    const media = await findMedia(session.mediaId)
    if (!media) throw uploadError('MEDIA_NOT_FOUND')
    return { session, media }
  }
  if (isCompleting(session)) throw await refuse(uploadError('UPLOAD_IN_PROGRESS', { retryAfter: 5 }))
  if (offset !== session.offset) throw await refuse(offsetMismatch(event, session.offset))

  let current = session
  if (declared !== 0) {
    const received = await receiveNext(event, session, declared, complete, refuse)
    current = received.session
    // Connexion coupée : personne ne lit cette réponse, le client relira le décalage.
    if (received.cut) return { session: current, media: null }
  }
  if (!complete) return { session: current, media: null }
  if (current.offset !== current.size) throw invalidPiece(`Upload-Complete: ?1 at ${current.offset} of ${current.size} bytes.`)
  return completeUpload(current, context)
}

/** Reçoit et range le morceau suivant. */
async function receiveNext(
  event: H3Event,
  session: UploadSession,
  declared: number | null,
  complete: boolean,
  refuse: (error: Error) => Promise<Error>,
): Promise<{ session: UploadSession, cut: boolean }> {
  const remaining = session.size - session.offset
  const maxSize = Math.min(session.chunkSize, remaining)
  if (getRequestHeader(event, 'content-type')?.split(';')[0]!.trim().toLowerCase() !== PARTIAL_UPLOAD_TYPE) {
    throw await refuse(invalidPiece(`Send each piece as raw bytes, with Content-Type: ${PARTIAL_UPLOAD_TYPE}.`))
  }
  if (declared !== null) {
    if (declared > maxSize) throw await refuse(invalidPiece(`The body exceeds the ${maxSize} bytes accepted at this offset.`))
    if (declared < UPLOAD_PIECE_MIN && declared < remaining) throw await refuse(tooSmall())
    if (complete && declared !== remaining) throw await refuse(invalidPiece(`Upload-Complete: ?1 requires the last ${remaining} bytes.`))
  }
  try {
    demoUploadGuard()?.check(event)
    await requireStagingRoom(declared ?? maxSize)
  }
  catch (error) {
    throw await refuse(error as Error)
  }

  const rules = session.offset === 0 ? await rulesOf(session) : null
  let refusal: Error | null = null
  let piece: ReceivedPiece
  try {
    piece = await receivePiece(event, {
      maxSize,
      ...(rules
        ? {
            inspect(header: Buffer) {
              const limit = uploadSizeLimit(header, rules)
              refusal = limit instanceof Error ? limit : session.size > limit ? uploadError('FILE_TOO_LARGE', { maxSize: limit }) : null
              return refusal
            },
          }
        : {}),
    })
  }
  catch (error) {
    // Type ou taille refusés d'après le contenu : rien de ce qui suivrait ne changerait la réponse.
    if (refusal && isClosingError(refusal)) await refuseUpload(session, refusal)
    throw error
  }
  try {
    demoUploadGuard()?.record(event, piece.size)
    if (piece.size < UPLOAD_PIECE_MIN && piece.size < remaining) throw tooSmall()
    return { session: await keepPiece(event, session, piece), cut: piece.cut }
  }
  finally {
    await piece.cleanup()
  }
}

async function rulesOf(session: UploadSession) {
  const replaced = session.replaces ? await findMedia(session.mediaId) : null
  if (session.replaces && !replaced) throw uploadError('MEDIA_NOT_FOUND')
  return sessionRules(requestOf(session), replaced?.kind)
}

/** Ferme un envoi refusé : code gardé pour qui relira l'envoi, morceaux supprimés. */
export async function refuseUpload(session: UploadSession, error: unknown): Promise<void> {
  if (await closeUpload(session, errorCodeOf(error))) await discardPieces(session.id)
}

/**
 * Range un morceau, puis avance le décalage (ER8), dans cet ordre : un décalage annoncé désigne toujours des octets
 * écrits. L'avance est conditionnée au décalage de départ ; de deux envois simultanés du même morceau, un seul
 * l'emporte, l'autre supprime son objet et reçoit 409 avec le bon décalage.
 */
async function keepPiece(event: H3Event, session: UploadSession, piece: ReceivedPiece): Promise<UploadSession> {
  const key = pieceKey(session.id, session.offset)
  try {
    await storePiece(key, piece.path, piece.size)
  }
  catch (error) {
    // Écriture interrompue (disque plein, S3 injoignable) : rien n'avance, le client renverra ce morceau.
    await deletePiece(key).catch(() => {})
    throw isDiskFull(error) ? storageFullError() : error
  }
  const offset = session.offset + piece.size
  const expiresAt = new Date(Date.now() + UPLOAD_SESSION_TTL_MS)
  const prisma = await usePrisma()
  // Une panne ici laisse un objet sans ligne, jamais l'inverse : il part avec le dossier de l'envoi.
  const kept = await prisma.$transaction(async (tx) => {
    const { count } = await tx.uploadSession.updateMany({
      where: { id: session.id, status: 'RECEIVING', offset: session.offset },
      data: { offset, expiresAt },
    })
    if (count !== 1) return false
    await tx.uploadPiece.create({ data: { sessionId: session.id, offset: session.offset, size: piece.size, storageKey: key } })
    return true
  }, JOB_TRANSACTION)
  if (kept) return { ...session, offset, expiresAt }

  await deletePiece(key).catch((error: unknown) => log.warn('upload.session.cleanup_failed', { uploadId: session.id }, error))
  const current = await findUpload(session.id, { key: session.owner })
  if (current.status === 'FAILED') throw recordedFailure(current)
  throw offsetMismatch(event, current.offset)
}

function tooSmall(): Error {
  return invalidPiece(`Every piece but the last holds at least ${UPLOAD_PIECE_MIN} bytes.`)
}

/** 409 avec le bon décalage, dans l'en-tête et dans le corps : le client repart de là sans autre appel. */
function offsetMismatch(event: H3Event, offset: number): Error {
  setResponseHeader(event, 'Upload-Offset', String(offset))
  return uploadError('UPLOAD_OFFSET_MISMATCH', { offset })
}
