import { parseAspect, PRESET_NAME_PATTERN } from '@surge-media/client'
import type { ComponentDoc, PropControl, PropDoc } from './schema'

/**
 * Valeurs des props dans l'atelier : validation stricte (une valeur reçue par l'adresse n'est jamais injectée telle
 * quelle, PG11), comparaison avec la valeur par défaut, passage dans l'adresse.
 */
export type PropValues = Record<string, unknown>

/** Genres d'une liste de médias (contrôle `mediaQuery`). */
export const QUERY_KINDS = ['image', 'video', 'audio'] as const
const TRANSFORM_ROTATIONS = [0, 90, 180, 270] as const
const TRANSFORM_FLIPS = ['h', 'v', 'hv'] as const
const ART_FITS = ['cover', 'contain', 'inside'] as const
const MAX_TEXT = 300
const MAX_ART_SOURCES = 4
// Caractères de contrôle : refusés dans toute saisie.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/

/** Rapport lisible (`16/9`, `4:3`, `1.5`, `1`). */
export function isAspect(value: string): boolean {
  return value.length <= 12 && /^\d+(?:\.\d+)?(?:[/:]\d+(?:\.\d+)?)?$/.test(value) && (parseAspect(value) ?? 0) > 0
}

/** Media query d'une `<source>` : entre parenthèses, sans balise ni guillemet. */
export function isMediaQuery(value: string): boolean {
  return value.length <= 120 && /^\(.+\)$/.test(value) && !/[<>"'`]/.test(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validTransform(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(value)) return undefined
  const result: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) {
    if (key === 'quality' && Number.isInteger(field) && (field as number) >= 1 && (field as number) <= 100) result.quality = field
    else if (key === 'rotate' && TRANSFORM_ROTATIONS.includes(field as 0)) result.rotate = field
    else if (key === 'flip' && TRANSFORM_FLIPS.includes(field as 'h')) result.flip = field
    else if (key === 'background' && typeof field === 'string' && /^[0-9a-f]{6}$/i.test(field)) result.background = field.toLowerCase()
    else return undefined
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function validArtSources(value: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ART_SOURCES) return undefined
  const rows: Record<string, unknown>[] = []
  for (const row of value) {
    if (!isPlainObject(row) || typeof row.media !== 'string' || !isMediaQuery(row.media)) return undefined
    const clean: Record<string, unknown> = { media: row.media }
    for (const [key, field] of Object.entries(row)) {
      if (key === 'media') continue
      if (key === 'aspect' && (typeof field === 'number' ? field > 0 && Number.isFinite(field) : typeof field === 'string' && isAspect(field))) clean.aspect = field
      else if (key === 'fit' && ART_FITS.includes(field as 'cover')) clean.fit = field
      else return undefined
    }
    rows.push(clean)
  }
  return rows
}

function validMediaQuery(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(value)) return undefined
  const { kind, ...others } = value
  if (Object.keys(others).length > 0) return undefined
  if (kind === undefined) return {}
  return QUERY_KINDS.includes(kind as 'image') ? { kind } : undefined
}

/** Valeur acceptée par le contrôle, ou undefined (valeur refusée, ou vide = valeur par défaut). */
export function validValue(control: PropControl, value: unknown): unknown {
  switch (control.kind) {
    case 'switch':
      return typeof value === 'boolean' ? value : undefined
    case 'select':
      return typeof value === 'string' && control.options.includes(value) ? value : undefined
    case 'text': {
      if (typeof value !== 'string') return undefined
      const text = value.trim()
      if (!text || text.length > (control.maxLength ?? MAX_TEXT) || CONTROL_CHARACTERS.test(text)) return undefined
      return !control.validate || control.validate(text) ? text : undefined
    }
    case 'number':
      return typeof value === 'number' && Number.isInteger(value) && value >= control.min && value <= control.max ? value : undefined
    case 'numberList':
      return Array.isArray(value) && value.length > 0 && value.length <= control.maxItems
        && value.every(item => Number.isInteger(item) && item >= control.min && item <= control.max)
        ? [...value]
        : undefined
    case 'choices':
      return Array.isArray(value) && value.length > 0 && value.every(item => control.options.includes(item))
        ? control.options.filter(option => value.includes(option))
        : undefined
    case 'preset':
      return typeof value === 'string' && PRESET_NAME_PATTERN.test(value) ? value : undefined
    case 'presets':
      return Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every(item => typeof item === 'string' && PRESET_NAME_PATTERN.test(item))
        ? [...new Set(value as string[])]
        : undefined
    case 'transform':
      return validTransform(value)
    case 'artSources':
      return validArtSources(value)
    case 'mediaQuery':
      return validMediaQuery(value)
  }
}

/** Égalité de deux valeurs de props (tableaux et objets comparés en profondeur). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameValue(item, b[index]))
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => sameValue(a[key], b[key]))
  }
  return false
}

/** Valeur par défaut d'une prop (les tableaux vides par défaut valent « aucune valeur »). */
export function defaultValue(prop: PropDoc): unknown {
  return Array.isArray(prop.default) && prop.default.length === 0 ? undefined : prop.default
}

export function isDefaultValue(prop: PropDoc, value: unknown): boolean {
  return value === undefined || sameValue(value, defaultValue(prop))
}

/**
 * Props modifiées seulement, validées et dans l'ordre de la fiche, avec les props toujours données (`base`) : ce que
 * montre le code généré.
 */
export function changedProps(doc: ComponentDoc, values: PropValues): PropValues {
  const result: PropValues = {}
  for (const [name, prop] of Object.entries(doc.props)) {
    if (prop.control === false) continue
    const value = validValue(prop.control, values[name]) ?? doc.base?.[name]
    if (value !== undefined && !isDefaultValue(prop, value)) result[name] = value
  }
  return result
}

/** Tous les genres, dans l'adresse. */
const ALL_KINDS = 'all'

/** Texte d'une valeur dans l'adresse. */
export function toQueryValue(control: PropControl, value: unknown): string {
  switch (control.kind) {
    case 'switch':
      return value ? 'true' : 'false'
    case 'numberList':
    case 'choices':
    case 'presets':
      return (value as unknown[]).join(',')
    case 'transform':
    case 'artSources':
      return JSON.stringify(value)
    case 'mediaQuery':
      return (value as { kind?: string }).kind ?? ALL_KINDS
    default:
      return String(value)
  }
}

/** Valeur lue dans l'adresse, validée par la fiche ; undefined si elle est illisible ou refusée. */
export function fromQueryValue(control: PropControl, raw: string): unknown {
  if (raw.length > 2000) return undefined
  switch (control.kind) {
    case 'switch':
      return raw === 'true' ? true : raw === 'false' ? false : undefined
    case 'number':
      return /^-?\d+$/.test(raw) ? validValue(control, Number(raw)) : undefined
    case 'numberList':
      return /^\d+(?:,\d+)*$/.test(raw) ? validValue(control, raw.split(',').map(Number)) : undefined
    case 'choices':
    case 'presets':
      return validValue(control, raw.split(','))
    case 'transform':
    case 'artSources':
      try {
        return validValue(control, JSON.parse(raw))
      }
      catch {
        return undefined
      }
    case 'mediaQuery':
      return validValue(control, raw === ALL_KINDS ? {} : { kind: raw })
    default:
      return validValue(control, raw)
  }
}

/** Copie d'un objet sans une clé (saisie effacée, paramètre retiré). */
export function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
}
