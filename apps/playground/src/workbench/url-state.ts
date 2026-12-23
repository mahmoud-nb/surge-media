import type { LocationQuery } from 'vue-router'
import type { ComponentDoc } from '../docs/schema'
import { editableProps, REAL_SCENARIO } from '../docs/schema'
import { fromQueryValue, isDefaultValue, type PropValues, sameValue, toQueryValue } from '../docs/values'

/**
 * État de l'atelier dans l'adresse (PG11) : `?media=cm…&scenario=…&aspect=16%2F9&sizes=…`, props modifiées seulement
 * (et le scénario s'il n'est pas celui par défaut). Chaque
 * valeur lue est validée par la fiche ; une valeur inconnue ou refusée est ignorée, jamais injectée.
 */
const MEDIA_ID = /^[a-z0-9]{1,40}$/i

export interface WorkbenchQuery {
  mediaId: string | null
  /** Scénario choisi, null pour celui par défaut de la fiche. */
  scenario: string | null
  props: PropValues
}

function defaultScenario(doc: ComponentDoc): string {
  return doc.defaultScenario ?? REAL_SCENARIO
}

/** Scénario connu de la fiche, différent de celui par défaut ; sinon null. */
export function validScenario(doc: ComponentDoc, value: string | null): string | null {
  if (value === null || value === defaultScenario(doc)) return null
  return value === REAL_SCENARIO || doc.scenarios?.some(scenario => scenario.id === value) ? value : null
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
  return { mediaId: media && MEDIA_ID.test(media) ? media : null, scenario: validScenario(doc, first(query.scenario)), props }
}

/** `props` : props modifiées et validées (`changedProps`), dans l'ordre de la fiche. */
export function encodeQuery(doc: ComponentDoc, state: WorkbenchQuery): Record<string, string> {
  const query: Record<string, string> = {}
  if (state.mediaId) query.media = state.mediaId
  const scenario = validScenario(doc, state.scenario)
  if (scenario) query.scenario = scenario
  for (const [name, value] of Object.entries(state.props)) {
    const prop = doc.props[name]
    // Une prop toujours donnée (`base`) n'est dans l'adresse que si elle a été changée.
    if (prop && prop.control !== false && !sameValue(value, doc.base?.[name])) query[name] = toQueryValue(prop.control, value)
  }
  return query
}
