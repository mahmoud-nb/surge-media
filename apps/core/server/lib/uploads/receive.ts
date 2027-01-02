import { createWriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import { join } from 'node:path'
import type { H3Event } from 'h3'
import { UPLOAD_CHUNK_SIZE, UPLOAD_PIECE_MIN } from '#shared/utils/uploads'
import { SNIFF_HEADER_BYTES } from '../media/sniff'
import { drainRequest, temporaryDirectory, UPLOAD_IDLE_TIMEOUT_MS } from '../media/upload'
import { withSpan } from '../tracing'
import { invalidPiece, isDiskFull, storageFullError, uploadError } from './errors'

/** Morceau reçu, écrit dans un fichier temporaire (à supprimer avec `cleanup`). */
export interface ReceivedPiece {
  path: string
  size: number
  /** Connexion coupée avant la fin du corps : ce qui est arrivé est gardé, personne ne lit la réponse. */
  cut: boolean
  cleanup: () => Promise<void>
}

export interface PieceOptions {
  /** Octets acceptés au plus : taille d'un morceau, bornée par ce qui reste du fichier. */
  maxSize: number
  /** Premiers octets du fichier (premier morceau seulement) : l'erreur rendue arrête la lecture aussitôt. */
  inspect?: (header: Buffer) => Error | null
}

/**
 * Corps d'une requête refusée sans avoir été lu : vidangé pour que la réponse arrive et que la connexion serve encore.
 * Borné par le plus grand morceau réglable, pas par celui de l'envoi : un morceau trop gros reçoit ainsi son explication.
 */
export async function discardPiece(event: H3Event): Promise<void> {
  drainRequest(event.node.req, UPLOAD_CHUNK_SIZE.max)
  await bodyDrained(event)
}

/**
 * Connexion à usage unique (`Connection: close`, nginx par défaut) : Node la ferme dès la réponse partie, et des octets
 * encore en route feraient perdre cette réponse au client ou au mandataire. Le refus attend alors la fin du morceau,
 * bornée par sa taille et par 60 s sans donnée ; sur une connexion gardée, il part aussitôt.
 */
async function bodyDrained(event: H3Event): Promise<void> {
  const { req, res } = event.node
  if (res.shouldKeepAlive || req.complete || req.destroyed) return
  await new Promise<void>((resolve) => {
    req.once('end', resolve)
    req.once('close', resolve)
  })
}

/**
 * Reçoit le corps brut d'un `PATCH` dans un fichier temporaire : sa taille exacte doit être connue avant de le ranger
 * (S3 l'exige), et un morceau coupé n'a pas la taille annoncée. Connexion perdue, ou 60 s sans donnée : ce qui est
 * arrivé est gardé à partir de 64 Kio (ER5), sinon une connexion lente n'avancerait jamais. Jamais chargé en mémoire.
 */
export function receivePiece(event: H3Event, options: PieceOptions): Promise<ReceivedPiece> {
  return withSpan('media.receive_piece', {}, async (span) => {
    const piece = await receive(event, options)
    span?.set({ 'surgemedia.file.size': piece.size })
    return piece
  })
}

async function receive(event: H3Event, { maxSize, inspect }: PieceOptions): Promise<ReceivedPiece> {
  const request = event.node.req
  const { directory, cleanup } = await temporaryDirectory()
  const path = join(directory, 'piece')
  const output = createWriteStream(path)
  // Une erreur tardive (écriture en cours pendant un abandon) ne doit jamais devenir une exception non interceptée.
  output.on('error', () => {})
  try {
    const cut = await new Promise<'closed' | 'idle' | null>((resolve, reject) => {
      let received = 0
      let header: Buffer[] | null = inspect ? [] : null
      let idle: ReturnType<typeof setTimeout> | undefined
      let settled = false
      const settle = (): boolean => {
        if (settled) return false
        settled = true
        clearTimeout(idle)
        request.unpipe(output)
        request.off('data', onData)
        request.off('end', onEnd)
        request.off('close', onCut)
        request.off('error', onCut)
        output.off('error', fail)
        return true
      }
      const fail = (error: Error) => {
        if (!settle()) return
        reject(error)
        drainRequest(request, maxSize)
      }
      /** Type et limite, dès que l'en-tête est complet (ou à la fin d'un fichier plus court). */
      const check = (): boolean => {
        const error = header && inspect!(Buffer.concat(header))
        header = null
        if (error) fail(error)
        return !error
      }
      const arm = () => {
        clearTimeout(idle)
        idle = setTimeout(() => {
          // Réseau perdu sans fermeture : ce qui est arrivé est gardé comme après une coupure, la connexion ne sert plus.
          setResponseHeader(event, 'Connection', 'close')
          if (settle()) resolve('idle')
        }, UPLOAD_IDLE_TIMEOUT_MS)
      }
      const onData = (chunk: Buffer) => {
        arm()
        received += chunk.length
        if (received > maxSize) return fail(invalidPiece(`The body exceeds the ${maxSize} bytes accepted at this offset.`))
        if (!header) return
        header.push(chunk)
        if (received >= SNIFF_HEADER_BYTES) check()
      }
      const onEnd = () => {
        if (header && received > 0 && !check()) return
        if (settle()) resolve(null)
      }
      const onCut = () => {
        if (settle()) resolve('closed')
      }
      output.once('error', fail)
      // Connexion déjà coupée pendant les contrôles : plus rien n'arrivera, aucun événement ne viendra.
      if (request.destroyed) return onCut()
      request.on('data', onData)
      request.once('end', onEnd)
      request.once('close', onCut)
      request.once('error', onCut)
      request.pipe(output, { end: false })
      arm()
    })
    output.end()
    await finished(output)
    const size = output.bytesWritten
    if (cut && size < UPLOAD_PIECE_MIN) {
      throw cut === 'idle' ? uploadError('UPLOAD_TIMEOUT', { timeout: UPLOAD_IDLE_TIMEOUT_MS / 1000 }) : createError({ statusCode: 400, statusMessage: 'Upload aborted' })
    }
    return { path, size, cut: cut !== null, cleanup }
  }
  catch (error) {
    output.destroy()
    await cleanup()
    await bodyDrained(event)
    throw isDiskFull(error) ? storageFullError() : error
  }
}
