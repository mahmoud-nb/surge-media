import { randomBytes } from 'node:crypto'
import type { MediaMetadataInput } from '#shared/schemas/media'
import { acceptedMimeTypes, type MediaKind, mediaKindForMime } from '#shared/utils/media'
import { UPLOAD_SESSION_TTL_MS, UPLOAD_SESSIONS_MAX, type UploadStatusName } from '#shared/utils/uploads'
import type { Media, Prisma, UploadSession, UploadStatus } from '../../generated/prisma/client'
import { releaseDelegatedUse } from '../access/delegated'
import type { Principal } from '../access/principal'
import { log } from '../log'
import { newMediaId } from '../media/keys'
import { type UploadRules, uploadRules } from '../media/limits'
import { videoProcessingActive } from '../video-processing/status'
import { storageFullError, uploadError } from './errors'
import { useUploadSessionSettings } from './settings'
import { deletePieces, stagingFreeBytes } from './staging'

/**
 * Sessions d'envoi reprenables (.claude/architecture-resumable-uploads.md) : ouverture avec ses garde-fous, relecture,
 * annulation, fermeture et purge. Tout l'état est en base et les morceaux dans le stockage : une requête peut arriver
 * sur n'importe quelle instance, avant ou après un redémarrage. Morceaux et fin d'envoi : append.ts, complete.ts.
 */

/** Envois ouverts : morceaux attendus, ou fin d'envoi en cours ou à relancer. */
export const OPEN_STATUSES = ['RECEIVING', 'COMPLETING'] as const satisfies readonly UploadStatus[]

/** Auteur d'un envoi, seul à pouvoir le continuer, et plafonds d'envois ouverts qui s'appliquent à lui. */
export interface UploadOwner {
  key: string
  tokenId: string | null
  grantId: string | null
  quotas: { where: Prisma.UploadSessionWhereInput, max: number }[]
}

/** Compte de l'administration. */
export function userUploadOwner(userId: string): UploadOwner {
  const key = `user:${userId}`
  return { key, tokenId: null, grantId: null, quotas: [{ where: { owner: key }, max: UPLOAD_SESSIONS_MAX.owner }] }
}

/**
 * Appelant de l'API v1. Jeton délégué : émetteur et sujet final, pas le jeton lui-même (15 minutes par défaut) ; un
 * jeton renouvelé continue donc l'envoi. Sans sujet, le plafond par personne s'applique au jeton.
 */
export function principalUploadOwner(principal: Pick<Principal, 'credential' | 'delegated'>): UploadOwner {
  const tokenId = principal.credential.id
  const perToken = { where: { tokenId }, max: UPLOAD_SESSIONS_MAX.token }
  const grant = principal.delegated
  if (!grant) return { key: `token:${tokenId}`, tokenId, grantId: null, quotas: [perToken] }
  const key = `delegated:${tokenId}:${grant.subject ?? ''}`
  const person = grant.subject ? { owner: key } : { grantId: grant.jti }
  return { key, tokenId, grantId: grant.jti, quotas: [{ where: person, max: UPLOAD_SESSIONS_MAX.owner }, perToken] }
}

/** Ce qui est figé à l'ouverture (colonne `request`) : champs du média, puis contraintes du jeton délégué. */
export interface UploadRequest {
  input: MediaMetadataInput
  tagIds: string[]
  sourceRef: string | null
  types: string[] | null
  maxSize: number | null
}

export function requestOf(session: Pick<UploadSession, 'request'>): UploadRequest {
  return session.request as unknown as UploadRequest
}

/** Règles d'envoi d'une session : types que l'installation accepte en ce moment, restreints par ce qui a été figé. */
export async function sessionRules(request: Pick<UploadRequest, 'types' | 'maxSize'>, expectedKind?: MediaKind): Promise<UploadRules> {
  const rules = uploadRules(request.types ?? undefined, request.maxSize ?? undefined, acceptedMimeTypes(await videoProcessingActive()))
  return expectedKind ? { ...rules, expectedKind } : rules
}

/** Plus grande taille admise avant de connaître le type ; remplacement : celle du genre du média. */
function largestFor(rules: UploadRules): number {
  const types = rules.expectedKind ? rules.acceptedTypes.filter(type => mediaKindForMime(type) === rules.expectedKind) : rules.acceptedTypes
  return Math.max(0, ...types.map(type => rules.maxSizeFor(type)))
}

export interface NewUpload {
  projectId: string | null
  owner: UploadOwner
  filename: string
  size: number
  checksum?: string | null
  lastModified?: Date | null
  request: UploadRequest
  /** Média dont le fichier est remplacé ; absent : nouveau média. */
  replaced?: Pick<Media, 'id' | 'kind'>
}

/** Octets déjà rangés de tous les envois ouverts. */
export async function pendingBytes(): Promise<number> {
  const prisma = await usePrisma()
  const { _sum } = await prisma.uploadSession.aggregate({ _sum: { offset: true }, where: { status: { in: [...OPEN_STATUSES] } } })
  return Number(_sum.offset ?? 0)
}

/**
 * Place pour `bytes` octets de plus (ER17) : volume total en attente, compté sur ce qui est réellement reçu (annoncer
 * de gros fichiers sans rien envoyer ne bloque personne), et espace libre du disque avec 10 % de marge.
 */
export async function requireStagingRoom(bytes: number): Promise<void> {
  const { stagingMax } = useUploadSessionSettings()
  const [pending, free] = await Promise.all([pendingBytes(), stagingFreeBytes()])
  if (pending + bytes <= stagingMax && (free === null || free >= bytes * 1.1)) return
  log.warn('upload.session.storage_full', { pending, needed: bytes, max: stagingMax, free })
  throw storageFullError()
}

/** Ouvre un envoi : type et taille possibles, plafonds, place ; aucun octet n'est encore reçu. */
export async function openUpload(upload: NewUpload, now = new Date()): Promise<UploadSession> {
  const rules = await sessionRules(upload.request, upload.replaced?.kind)
  if (rules.acceptedTypes.length === 0) throw uploadError('UNSUPPORTED_TYPE', { accepted: [] })
  const largest = largestFor(rules)
  if (upload.size > largest) throw uploadError('FILE_TOO_LARGE', { maxSize: largest })

  const prisma = await usePrisma()
  for (const { where, max } of upload.owner.quotas) {
    const open = await prisma.uploadSession.count({ where: { ...where, status: { in: [...OPEN_STATUSES] }, expiresAt: { gt: now } } })
    if (open >= max) throw uploadError('TOO_MANY_UPLOADS', { max })
  }
  await requireStagingRoom(upload.size)

  return prisma.uploadSession.create({
    data: {
      id: randomBytes(16).toString('hex'),
      projectId: upload.projectId,
      owner: upload.owner.key,
      tokenId: upload.owner.tokenId,
      grantId: upload.owner.grantId,
      mediaId: upload.replaced?.id ?? newMediaId(),
      replaces: Boolean(upload.replaced),
      filename: upload.filename,
      size: upload.size,
      checksum: upload.checksum ?? null,
      lastModified: upload.lastModified ?? null,
      request: upload.request as unknown as Prisma.InputJsonObject,
      chunkSize: useUploadSessionSettings().chunkSize,
      createdAt: now,
      expiresAt: new Date(now.getTime() + UPLOAD_SESSION_TTL_MS),
    },
  })
}

/** Envoi de cet auteur, non expiré ; 404 sinon (jamais d'indice sur l'envoi d'un autre). Comparaison à l'identique (MySQL). */
export async function findUpload(id: string, owner: Pick<UploadOwner, 'key'>, now = new Date()): Promise<UploadSession> {
  const prisma = await usePrisma()
  const session = /^[a-f0-9]{32}$/.test(id) ? await prisma.uploadSession.findUnique({ where: { id } }) : null
  if (!session || session.owner !== owner.key || session.expiresAt <= now) throw uploadError('UPLOAD_NOT_FOUND')
  return session
}

/** Fin d'envoi tenue par un processus en vie (bail non échu). */
export function isCompleting(session: Pick<UploadSession, 'status' | 'leaseUntil'>, now = new Date()): boolean {
  return session.status === 'COMPLETING' && session.leaseUntil !== null && session.leaseUntil > now
}

/** État exposé : une fin d'envoi interrompue (bail échu) se présente comme un fichier complet à relancer. */
export function uploadStatus(session: Pick<UploadSession, 'status' | 'leaseUntil'>, now = new Date()): UploadStatusName {
  if (session.status === 'COMPLETING' && !isCompleting(session, now)) return 'receiving'
  return session.status.toLowerCase() as UploadStatusName
}

/** Envois ouverts d'un compte, le plus récent d'abord (administration : « Envois interrompus »). */
export async function listOpenUploads(owner: Pick<UploadOwner, 'key'>, now = new Date()): Promise<UploadSession[]> {
  const prisma = await usePrisma()
  return prisma.uploadSession.findMany({
    where: { owner: owner.key, status: { in: [...OPEN_STATUSES] }, expiresAt: { gt: now } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
}

/** Morceaux supprimés (objets, puis lignes) ; un échec est journalisé, et la purge repasse derrière. */
export async function discardPieces(sessionId: string): Promise<boolean> {
  try {
    await deletePieces(sessionId)
    const prisma = await usePrisma()
    await prisma.uploadPiece.deleteMany({ where: { sessionId } })
    return true
  }
  catch (error) {
    log.warn('upload.session.cleanup_failed', { uploadId: sessionId }, error)
    return false
  }
}

/**
 * Ferme un envoi ouvert (refus définitif, annulation, expiration) ; false si une autre requête l'a fait avant. Seul
 * celui qui ferme rend la place du jeton délégué : elle ne l'est jamais deux fois.
 */
export async function closeUpload(
  session: Pick<UploadSession, 'id' | 'grantId'>,
  errorCode: string | null,
  guard: Prisma.UploadSessionWhereInput = {},
  now = new Date(),
): Promise<boolean> {
  const prisma = await usePrisma()
  const { count } = await prisma.uploadSession.updateMany({
    where: { id: session.id, status: { in: [...OPEN_STATUSES] }, ...guard },
    data: { status: 'FAILED', errorCode, lockedBy: null, leaseUntil: null, expiresAt: new Date(now.getTime() + UPLOAD_SESSION_TTL_MS) },
  })
  if (count !== 1) return false
  if (session.grantId) await releaseDelegatedUse(session.grantId)
  return true
}

/** Aucune fin d'envoi en cours : condition d'écriture d'une annulation ou d'une expiration. */
function idle(now: Date): Prisma.UploadSessionWhereInput {
  return { OR: [{ status: 'RECEIVING' }, { leaseUntil: { lte: now } }, { leaseUntil: null }] }
}

/** Annule un envoi et oublie ses morceaux ; un envoi terminé est seulement oublié, son média reste. */
export async function cancelUpload(session: UploadSession, now = new Date()): Promise<void> {
  if (isCompleting(session, now)) throw uploadError('UPLOAD_IN_PROGRESS', { retryAfter: 5 })
  if ((OPEN_STATUSES as readonly string[]).includes(session.status) && !await closeUpload(session, null, idle(now), now)) {
    const current = await findUpload(session.id, { key: session.owner }, now)
    if (isCompleting(current, now)) throw uploadError('UPLOAD_IN_PROGRESS', { retryAfter: 5 })
  }
  await forgetUpload(session.id, now)
}

/** Ligne supprimée après ses morceaux ; s'ils résistent (stockage injoignable), elle reste, expirée, pour la purge. */
async function forgetUpload(id: string, now: Date): Promise<boolean> {
  const prisma = await usePrisma()
  if (await discardPieces(id)) {
    await prisma.uploadSession.deleteMany({ where: { id } })
    return true
  }
  await prisma.uploadSession.updateMany({ where: { id }, data: { expiresAt: now } })
  return false
}

const PURGE_BATCH = 100

/** Purge horaire (ER15) : envois expirés, terminés ou non, avec leurs morceaux ; nombre d'envois supprimés. */
export async function purgeUploads(now = new Date()): Promise<number> {
  const prisma = await usePrisma()
  let purged = 0
  let after = ''
  for (;;) {
    const expired = await prisma.uploadSession.findMany({
      where: { id: { gt: after }, expiresAt: { lte: now } },
      orderBy: { id: 'asc' },
      take: PURGE_BATCH,
    })
    for (const session of expired) {
      if (isCompleting(session, now)) continue
      const open = (OPEN_STATUSES as readonly string[]).includes(session.status)
      if (open && !await closeUpload(session, null, { AND: [idle(now), { expiresAt: { lte: now } }] }, now)) continue
      if (await forgetUpload(session.id, now)) purged++
    }
    if (expired.length < PURGE_BATCH) return purged
    after = expired.at(-1)!.id
  }
}
