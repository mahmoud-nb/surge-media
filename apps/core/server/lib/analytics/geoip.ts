import { type FileHandle, open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { COUNTRY_UNKNOWN } from '#shared/utils/analytics'
import { type CountryDatabase, openCountryDatabase } from './mmdb'
import type { LogFunction } from '../log'

/**
 * Pays des requêtes (architecture-analytics § 4.1 et AN21) : base MMDB **locale** fournie par l'exploitant
 * (NUXT_ANALYTICS_GEOIP_DB), jamais de service distant. L'adresse est lue en mémoire le temps de la recherche ; seul le
 * code du pays est compté. Le fichier est relu quand sa date ou sa taille change (mise à jour hebdomadaire ou mensuelle
 * par `geoipupdate`), sans redémarrage ; une nouvelle version illisible laisse la précédente en service.
 */

/** Erreurs d'ouverture qui veulent dire « pas de fichier à ce chemin » ; les autres (droits…) : fichier illisible. */
const ABSENT = new Set(['ENOENT', 'ENOTDIR', 'EISDIR'])

/** Une base de villes complète fait environ 130 Mo ; au-delà de 512 Mo, le chemin désigne autre chose. */
const MAX_BYTES = 512 * 1024 * 1024

export type GeoipState = 'off' | 'ready' | 'missing' | 'invalid'

export interface GeoipStatus {
  state: GeoipState
  /** Type déclaré et date de construction de la base en service (ms) ; null sans base. */
  type: string | null
  builtAt: number | null
}

export interface GeoipReader {
  /** Code ISO du pays, `(inconnu)` pour une adresse absente de la base ; null sans base chargée. */
  country: (address: string | undefined) => string | null
  /** Charge la base, ou la recharge si le fichier a changé. Ne lève jamais. */
  refresh: () => Promise<void>
  status: () => GeoipStatus
}

export function createGeoipReader(path: string, warn: LogFunction = () => {}): GeoipReader {
  const file = path.trim() ? resolve(path.trim()) : null
  let database: CountryDatabase | null = null
  let state: GeoipState = file ? 'missing' : 'off'
  /** Date et taille du dernier fichier examiné, bon ou mauvais. */
  let seen = ''
  let problem = ''

  /** Une seule alerte par problème : la vérification revient chaque minute. */
  function report(event: 'stats.geoip.missing' | 'stats.geoip.missing_kept' | 'stats.geoip.unreadable' | 'stats.geoip.unreadable_kept', reason = '') {
    const next = `${event} ${reason}`
    if (next !== problem) warn(event, { file, reason })
    problem = next
  }

  /** Fichier en cours de remplacement ou retiré : la base déjà chargée reste en service. */
  function absent() {
    if (!database) state = 'missing'
    seen = ''
    report(database ? 'stats.geoip.missing_kept' : 'stats.geoip.missing')
  }

  return {
    country(address) {
      if (!database) return null
      return (address ? database.country(address) : null) ?? COUNTRY_UNKNOWN
    },

    async refresh() {
      if (!file) return
      // Ouvert une seule fois : la taille contrôlée est celle du contenu lu, même si le fichier est remplacé entre-temps.
      let handle: FileHandle | undefined
      try {
        handle = await open(file, 'r')
        const info = await handle.stat()
        if (!info.isFile()) return absent()
        const signature = `${info.mtimeMs}:${info.size}`
        if (signature === seen) return
        seen = signature
        if (info.size > MAX_BYTES) throw new Error(`${info.size} bytes`)
        database = openCountryDatabase(await handle.readFile())
        state = 'ready'
        problem = ''
      }
      catch (error) {
        if (!handle && ABSENT.has((error as NodeJS.ErrnoException).code ?? '')) return absent()
        if (!database) state = 'invalid'
        report(database ? 'stats.geoip.unreadable_kept' : 'stats.geoip.unreadable', (error as Error).message)
      }
      finally {
        await handle?.close().catch(() => {})
      }
    },

    status: () => ({ state, type: database?.type ?? null, builtAt: database?.builtAt || null }),
  }
}
