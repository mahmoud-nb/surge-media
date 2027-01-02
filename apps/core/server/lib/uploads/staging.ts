import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { createLocalStorage, type MediaStorage, useMediaStorage } from '../storage'
import { useUploadSessionSettings } from './settings'

/**
 * Rangement des morceaux d'un envoi reprenable (ER6, ER7) : un objet immuable par morceau, sous `uploads/<envoi>/`,
 * dans le stockage des médias (disque ou S3, donc commun à toutes les instances et gardé après un redémarrage), ou
 * dans un dossier local choisi par l'installation. Ces clés ne sont jamais servies : `/m/` ne connaît que les
 * fichiers enregistrés en base.
 */

let staging: Promise<MediaStorage> | undefined

export function useStagingStorage(): Promise<MediaStorage> {
  const { stagingRoot } = useUploadSessionSettings()
  if (!stagingRoot) return useMediaStorage()
  staging ??= createLocalStorage(stagingRoot).catch((error: unknown) => {
    // Dossier inaccessible : nouvel essai à l'appel suivant, comme le stockage des médias.
    staging = undefined
    throw error
  })
  return staging
}

export function piecePrefix(sessionId: string): string {
  return `uploads/${sessionId}/`
}

/** Clé d'un morceau : décalage lisible, et aléa (deux envois du même morceau n'écrivent jamais le même objet). */
export function pieceKey(sessionId: string, offset: number): string {
  return `${piecePrefix(sessionId)}${String(offset).padStart(10, '0')}-${randomBytes(6).toString('hex')}`
}

export async function storePiece(key: string, path: string, size: number): Promise<void> {
  const storage = await useStagingStorage()
  await storage.put(key, createReadStream(path), { contentType: 'application/octet-stream', size })
}

/** Morceaux lus l'un après l'autre, dans l'ordre : le fichier envoyé. Un morceau absent lève `StorageFileMissing`. */
export function readPieces(keys: readonly string[]): Readable {
  return Readable.from((async function* () {
    const storage = await useStagingStorage()
    for (const key of keys) yield* await storage.getStream(key) as AsyncIterable<Buffer>
  })(), { objectMode: false })
}

export async function deletePiece(key: string): Promise<void> {
  await (await useStagingStorage()).delete(key)
}

export async function deletePieces(sessionId: string): Promise<void> {
  await (await useStagingStorage()).deletePrefix(piecePrefix(sessionId))
}

/** Dossier local des morceaux, ou null (S3). */
function localRoot(): string | null {
  const { stagingRoot } = useUploadSessionSettings()
  if (stagingRoot) return stagingRoot
  const storage = useRuntimeConfig().media.storage as { driver?: string, root?: string }
  return storage.driver === 'local' && storage.root ? resolve(storage.root) : null
}

/** Octets libres sur le disque des morceaux ; null quand la question ne se pose pas (S3, système sans taille). */
export async function stagingFreeBytes(): Promise<number | null> {
  const root = localRoot()
  if (!root) return null
  try {
    const { bavail, bsize, blocks } = await statfs(root)
    return blocks > 0 ? bavail * bsize : null
  }
  catch {
    return null
  }
}
