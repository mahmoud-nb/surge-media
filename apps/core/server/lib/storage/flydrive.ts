import { once } from 'node:events'
import { ReadStream } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import type { Disk } from 'flydrive'
import { StorageFileMissing, type ByteRange, type MediaStorage } from './types'

/** Lecture d'une plage d'octets, propre au pilote (Flydrive ne la propose pas). */
export type RangeReader = (key: string, range: ByteRange) => Promise<Readable>

const NOT_FOUND = new Set(['ENOENT', 'NoSuchKey', 'NotFound'])

/** Erreur « fichier introuvable » (fs : ENOENT, S3 : NoSuchKey), directe ou enveloppée par Flydrive (`cause`). */
function isNotFound(error: unknown): boolean {
  const { code, name, cause } = (error ?? {}) as { code?: string, name?: string, cause?: { code?: string, name?: string } }
  return [code, name, cause?.code, cause?.name].some(value => value !== undefined && NOT_FOUND.has(value))
}

/**
 * Attend l'ouverture d'un fichier local : `createReadStream` rend la main avant, et signale un fichier absent par
 * un événement `error` ultérieur. Sans écouteur à ce moment-là, c'est une exception non interceptée ; avec un
 * simple `pipe`, la destination attend sans fin (constaté le 2026-12-22 : sharp, donc la file des traitements).
 */
async function opened(stream: Readable): Promise<Readable> {
  if (stream instanceof ReadStream && stream.pending) await once(stream, 'open')
  return stream
}

/**
 * Adaptateur MediaStorage au-dessus d'un disque Flydrive (fs, S3, GCS…). Flydrive fournit
 * les flux, les métadonnées et la normalisation des clés (protection contre la traversée
 * de chemin) ; cet adaptateur ajoute le préfixe éventuel et une gestion homogène des absences.
 */
export function createFlydriveStorage(driver: string, disk: Disk, prefix = '', readRange?: RangeReader, localRoot?: string): MediaStorage {
  const full = (key: string) => `${prefix}${key}`

  return {
    driver,

    ...(localRoot
      ? {
          localPath(key: string) {
            // Clés générées par le serveur ; refus de toute remontée de dossier par sécurité.
            if (full(key).split('/').includes('..')) throw new Error('Invalid storage key')
            return join(localRoot, ...full(key).split('/'))
          },
        }
      : {}),

    async put(key, body: Readable, info) {
      await disk.putStream(full(key), body, { contentType: info.contentType, contentLength: info.size })
    },

    async getStream(key, range) {
      // Clés générées par le serveur ; refus de toute remontée de dossier par sécurité.
      if (range && readRange && full(key).split('/').includes('..')) throw new Error('Invalid storage key')
      try {
        return await opened(await (range && readRange ? readRange(full(key), range) : disk.getStream(full(key))))
      }
      catch (error) {
        throw isNotFound(error) ? new StorageFileMissing(key, { cause: error }) : error
      }
    },

    async copy(fromKey, toKey) {
      await disk.copy(full(fromKey), full(toKey))
    },

    async stat(key) {
      try {
        const meta = await disk.getMetaData(full(key))
        return { size: meta.contentLength }
      }
      catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },

    async delete(key) {
      try {
        await disk.delete(full(key))
      }
      catch (error) {
        if (!isNotFound(error)) throw error
      }
    },

    async deletePrefix(keyPrefix) {
      try {
        // Dossier entier (« variants/<média>/ ») : suppression directe.
        if (keyPrefix.endsWith('/')) return await disk.deleteAll(full(keyPrefix))
        // Début d'un nom de fichier (« variants/<média>/v3- ») : le pilote fs ne supprime que des dossiers
        // (`deleteAll` y viserait un chemin inexistant, sans erreur ni effet) → fichiers du dossier listés.
        const prefix = full(keyPrefix)
        const folder = prefix.slice(0, prefix.lastIndexOf('/') + 1)
        let paginationToken: string | undefined
        do {
          const page = await disk.listAll(folder, { recursive: false, paginationToken })
          for (const object of page.objects) {
            if (object.isFile && object.key.startsWith(prefix)) await disk.delete(object.key)
          }
          paginationToken = page.paginationToken
        } while (paginationToken)
      }
      catch (error) {
        if (!isNotFound(error)) throw error
      }
    },

    async healthcheck() {
      // Dossier local disparu ou volume démonté : `exists` répondrait simplement « absent ».
      if (localRoot) await access(localRoot)
      await disk.exists(full('.healthcheck'))
    },
  }
}
