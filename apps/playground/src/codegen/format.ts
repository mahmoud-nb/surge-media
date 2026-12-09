/** Mise en forme des valeurs dans le code généré : littéraux JavaScript et attributs de gabarit Vue. */

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const INLINE_LIMIT = 72

export function jsString(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'').replaceAll('\n', '\\n')}'`
}

function jsKey(key: string): string {
  return IDENTIFIER.test(key) ? key : jsString(key)
}

/** Littéral JavaScript d'une valeur ; sur une ligne s'il est court, sinon indenté (`indent` : niveau courant). */
export function jsLiteral(value: unknown, indent = ''): string {
  if (typeof value === 'string') return jsString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value === null || value === undefined) return String(value)
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    const inline = `[${value.map(item => jsLiteral(item)).join(', ')}]`
    if (inline.length + indent.length <= INLINE_LIMIT && !inline.includes('\n')) return inline
    return `[\n${value.map(item => `${inner}${jsLiteral(item, inner)},`).join('\n')}\n${indent}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return '{}'
  const inline = `{ ${entries.map(([key, item]) => `${jsKey(key)}: ${jsLiteral(item)}`).join(', ')} }`
  if (inline.length + indent.length <= INLINE_LIMIT && !inline.includes('\n')) return inline
  return `{\n${entries.map(([key, item]) => `${inner}${jsKey(key)}: ${jsLiteral(item, inner)},`).join('\n')}\n${indent}}`
}

/** Objet JavaScript toujours sur plusieurs lignes (une propriété par ligne). */
export function jsObjectBlock(values: Record<string, unknown>, indent = ''): string {
  const entries = Object.entries(values)
  if (entries.length === 0) return '{}'
  const inner = `${indent}  `
  return `{\n${entries.map(([key, item]) => `${inner}${jsKey(key)}: ${jsLiteral(item, inner)},`).join('\n')}\n${indent}}`
}

/** `objectFit` → `object-fit` (attributs des gabarits Vue). */
export function kebabCase(name: string): string {
  return name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

/** Attribut d'un composant Vue : texte statique, booléen vrai abrégé, sinon expression liée. */
export function vueAttribute(name: string, value: unknown): string {
  const attribute = kebabCase(name)
  if (typeof value === 'string') return `${attribute}="${escapeAttribute(value)}"`
  if (value === true) return attribute
  return `:${attribute}="${escapeAttribute(jsLiteral(value, '    ').replaceAll('\n', ' ').replace(/\s{2,}/g, ' '))}"`
}

/** Balise auto-fermante : sur une ligne si elle est courte, sinon un attribut par ligne. */
export function vueTag(name: string, attributes: string[], indent = '  '): string {
  const inline = `${indent}<${name} ${attributes.join(' ')} />`
  if (inline.length <= 100) return inline
  return `${indent}<${name}\n${attributes.map(attribute => `${indent}  ${attribute}`).join('\n')}\n${indent}/>`
}
