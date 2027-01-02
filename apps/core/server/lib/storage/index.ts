import { createReadStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { Disk } from 'flydrive'
import { createFlydriveStorage } from './flydrive'
import { tracedStorage } from './traced'
import type { MediaStorage, MediaStorageConfig } from './types'

export { StorageFileMissing, type MediaStorage } from './types'

/**
 * Crée le stockage configuré. Ajouter un backend (GCS, Azure…) = un `case` ici et, si besoin,
 * un adaptateur implémentant MediaStorage ; rien d'autre ne change.
 * Les pilotes sont importés à la demande : le SDK S3 n'est chargé que s'il est utilisé.
 */
async function createStorage(config: MediaStorageConfig): Promise<MediaStorage> {
  switch (config.driver) {
    case 'local': {
      const { FSDriver } = await import('flydrive/drivers/fs')
      // Chemin relatif résolu depuis le dossier de lancement (apps/core), comme la base SQLite.
      const location = resolve(config.root)
      await mkdir(location, { recursive: true })
      return createFlydriveStorage('local', new Disk(new FSDriver({ location, visibility: 'private' })), config.prefix,
        async (key, { start, end }) => createReadStream(join(location, key), { start, end }), location)
    }
    case 's3': {
      const { bucket, region, endpoint, accessKeyId, secretAccessKey, forcePathStyle } = config.s3
      const missing = Object.entries({ bucket, region, accessKeyId, secretAccessKey }).filter(([, value]) => !value).map(([name]) => name)
      if (missing.length > 0) {
        throw new Error(`[surge-media] Stockage S3 : paramètres manquants (${missing.join(', ')}), voir NUXT_MEDIA_STORAGE_S3_*.`)
      }
      const { S3Driver } = await import('flydrive/drivers/s3')
      const { GetObjectCommand, S3Client } = await import('@aws-sdk/client-s3')
      // Client créé ici (et non par Flydrive) pour lire aussi des plages d'octets (requêtes Range).
      const client = new S3Client({
        region,
        endpoint: endpoint || undefined,
        forcePathStyle,
        credentials: { accessKeyId, secretAccessKey },
        // Sommes de contrôle « aws-chunked » (défaut des SDK récents) seulement si le service
        // l'exige : des services compatibles S3 les stockent sinon dans le fichier (corrompu).
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      })
      const driver = new S3Driver({
        client,
        bucket,
        // Objets privés : la diffusion passe toujours par SurgeMedia (contrôle d'accès, en-têtes).
        visibility: 'private',
        // Beaucoup de services compatibles S3 (R2, MinIO…) ne gèrent pas les ACL.
        supportsACL: false,
      })
      return createFlydriveStorage('s3', new Disk(driver), config.prefix, async (key, { start, end }) => {
        const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=${start}-${end}` }))
        return object.Body as Readable
      })
    }
    default:
      throw new Error(`[surge-media] NUXT_MEDIA_STORAGE_DRIVER="${config.driver}" non supporté (valeurs : local, s3).`)
  }
}

/** Dossier local supplémentaire (morceaux des envois reprenables, NUXT_MEDIA_UPLOAD_STAGING_ROOT) : même pilote, autre racine. */
export async function createLocalStorage(root: string): Promise<MediaStorage> {
  const s3 = { bucket: '', region: '', endpoint: '', accessKeyId: '', secretAccessKey: '', forcePathStyle: false }
  return tracedStorage(await createStorage({ driver: 'local', root, prefix: '', s3 }))
}

let storage: Promise<MediaStorage> | undefined

/** Stockage des médias configuré (runtimeConfig.media.storage), créé au premier appel. */
export function useMediaStorage(): Promise<MediaStorage> {
  storage ??= createStorage(useRuntimeConfig().media.storage as MediaStorageConfig).then(tracedStorage).catch((error: unknown) => {
    // Échec (dossier inaccessible, paramètre manquant…) : nouvel essai à l'appel suivant
    // plutôt qu'une erreur mémorisée jusqu'au redémarrage.
    storage = undefined
    throw error
  })
  return storage
}
