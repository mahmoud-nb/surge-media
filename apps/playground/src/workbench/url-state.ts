import type { LocationQuery } from 'vue-router'
import type { ComponentDoc } from '../docs/schema'
import { editableProps } from '../docs/schema'
import { fromQueryValue, isDefaultValue, type PropValues, toQueryValue } from '../docs/values'

/**
 * État de l'atelier dans l'adresse (PG11) : `?media=cm…&aspect=16%2F9&sizes=…`, props modifiées seulement. Chaque
 * valeur lue est validée par la fiche ; une valeur inconnue ou refusée est ignorée, jamais injectée.
 */
const MEDIA_ID = /^[a-z0-9]{1,40}$/i

export interface WorkbenchQuery {
  mediaId: string | null
  props: PropValues
}

function first(value: LocationQuery[string] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === 'string' ? raw : null
}

export function decodeQuery(doc: ComponentDoc, query: LocationQuery): WorkbenchQuery {
  const media = first(query.media)
  const props: PropValues = {}
  for (const [name, prop] of editableProps(doc)) {
    const raw = first(query[name])
    if (raw === null) continue
    const value = fromQueryValue(prop.control, raw)
    if (value !== undefined && !isDefaultValue(prop, value)) props[name] = value
  }
  return { mediaId: media && MEDIA_ID.test(media) ? media : null, props }
}

/** `props` : props modifiées et validées (`changedProps`), dans l'ordre de la fiche. */
export function encodeQuery(doc: ComponentDoc, state: WorkbenchQuery): Record<string, string> {
  const query: Record<string, string> = {}
  if (state.mediaId) query.media = state.mediaId
  for (const [name, value] of Object.entries(state.props)) {
    const prop = doc.props[name]
    if (prop && prop.control !== false) query[name] = toQueryValue(prop.control, value)
  }
  return query
}
