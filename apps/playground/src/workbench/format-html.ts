/**
 * HTML rendu par l'aperçu, indenté pour l'inspecteur (PG16) : un élément par ligne, attributs sur une ligne ou un
 * par ligne au-delà de 80 caractères. Mis en forme dans l'iframe, sur le DOM du composant (`formatNodes`).
 */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const MAX_LINE = 80

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

function openTag(element: Element, indent: string): string {
  const name = element.tagName.toLowerCase()
  const attributes = [...element.attributes].map(attribute => (attribute.value === '' ? attribute.name : `${attribute.name}="${escapeAttribute(attribute.value)}"`))
  const inline = `${indent}<${[name, ...attributes].join(' ')}>`
  if (inline.length <= MAX_LINE || attributes.length < 2) return inline
  return [`${indent}<${name}`, ...attributes.map(attribute => `${indent}  ${attribute}`), `${indent}>`].join('\n')
}

function formatNode(node: Node, depth: number, lines: string[]): void {
  const indent = '  '.repeat(depth)
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent?.replace(/\s+/g, ' ').trim()
    if (text) lines.push(`${indent}${escapeText(text)}`)
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const element = node as Element
  const name = element.tagName.toLowerCase()
  lines.push(openTag(element, indent))
  if (VOID.has(name)) return
  const children = [...element.childNodes]
  const text = children.every(child => child.nodeType === Node.TEXT_NODE) ? element.textContent?.replace(/\s+/g, ' ').trim() ?? '' : null
  if (text !== null && lines[lines.length - 1]!.length + text.length + name.length + 3 <= MAX_LINE && !lines[lines.length - 1]!.includes('\n')) {
    lines[lines.length - 1] += `${escapeText(text)}</${name}>`
    return
  }
  for (const child of children) formatNode(child, depth + 1, lines)
  lines.push(`${indent}</${name}>`)
}

/**
 * Nœuds du DOM vivant, indentés : appelé dans l'iframe de l'aperçu sur le rendu du composant. Rien n'est relu
 * depuis une chaîne, donc aucun attribut `style` n'est analysé sous la CSP du playground (`style-src-attr`).
 * Commentaires (ancres des `v-if` de Vue) ignorés.
 */
export function formatNodes(nodes: Iterable<Node>): string {
  const lines: string[] = []
  for (const node of nodes) formatNode(node, 0, lines)
  return lines.join('\n')
}

/** Même mise en forme depuis du HTML (tests) : lecture par `<template>`, rien n'est exécuté ni chargé. */
export function formatHtml(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  return formatNodes(template.content.childNodes)
}
