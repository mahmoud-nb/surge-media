import { tracingActive, SPAN_KIND, withSpan, type Attributes } from '../tracing/tracer'
import type { MediaStorage } from './types'

/**
 * Accès au stockage mesurés dans les traces : pilote, opération et taille, jamais la clé (elle nomme le média et son
 * format). Lecture : jusqu'à l'ouverture du flux, pas son transfert. Traces coupées au démarrage : stockage rendu tel quel.
 */
export function tracedStorage(storage: MediaStorage): MediaStorage {
  if (!tracingActive()) return storage
  const kind = storage.driver === 'local' ? SPAN_KIND.internal : SPAN_KIND.client
  const measure = <T>(operation: string, attributes: Attributes, fn: () => Promise<T>) =>
    withSpan(`storage.${operation}`, { 'surgemedia.storage.driver': storage.driver, ...attributes }, fn, kind)
  return {
    ...storage,
    put: (key, body, info) => measure('put', { 'surgemedia.file.size': info.size, 'surgemedia.file.type': info.contentType }, () => storage.put(key, body, info)),
    getStream: (key, range) => measure('get', { 'surgemedia.storage.range': range ? true : undefined }, () => storage.getStream(key, range)),
    copy: (from, to) => measure('copy', {}, () => storage.copy(from, to)),
    stat: key => measure('stat', {}, () => storage.stat(key)),
    delete: key => measure('delete', {}, () => storage.delete(key)),
    deletePrefix: prefix => measure('delete_prefix', {}, () => storage.deletePrefix(prefix)),
  }
}
