import { SmImage, SmPicture } from '@surge-media/vue'
import { describe, expect, it } from 'vitest'
import type { Component } from 'vue'
import { DOCS } from '../src/docs'
import type { ComponentDoc, Localized } from '../src/docs/schema'
import { fromQueryValue, isDefaultValue, sameValue, toQueryValue, validValue } from '../src/docs/values'

/**
 * Les fiches ne peuvent pas dériver des composants (PG8) : mêmes props, dans le même ordre, mêmes valeurs par
 * défaut, mêmes événements ; textes en français et en anglais ; exemples valides.
 */
interface RuntimeProp {
  type?: unknown
  default?: unknown
}

const COMPONENTS: [Component, ComponentDoc][] = [
  [SmImage, DOCS['sm-image']!],
  [SmPicture, DOCS['sm-picture']!],
]

function runtimeProps(component: Component): Record<string, RuntimeProp> {
  return (component as { props: Record<string, RuntimeProp> }).props
}

function runtimeDefault(prop: RuntimeProp): unknown {
  const types = Array.isArray(prop.type) ? prop.type : [prop.type]
  if (typeof prop.default === 'function' && !types.includes(Function)) return (prop.default as () => unknown)()
  if (prop.default === undefined && types.length === 1 && types[0] === Boolean) return false
  return prop.default
}

function expectLocalized(text: Localized, where: string) {
  expect(text.fr.trim(), `${where} (fr)`).not.toBe('')
  expect(text.en.trim(), `${where} (en)`).not.toBe('')
  expect(text.en.includes('\''), `${where} (en) : apostrophe typographique`).toBe(false)
}

describe.each(COMPONENTS)('fiche de %s', (component, doc) => {
  const props = runtimeProps(component)

  it('a les mêmes props que le composant, dans le même ordre', () => {
    expect(Object.keys(doc.props)).toEqual(Object.keys(props))
  })

  it('a les mêmes valeurs par défaut', () => {
    for (const [name, prop] of Object.entries(doc.props)) {
      expect(sameValue(prop.default, runtimeDefault(props[name]!)), name).toBe(true)
    }
  })

  it('a les mêmes événements', () => {
    const emits = (component as { emits?: string[] }).emits ?? []
    expect(Object.keys(doc.events).sort()).toEqual([...emits].sort())
  })

  it('a ses textes en français et en anglais', () => {
    expectLocalized(doc.summary, 'résumé')
    for (const [name, prop] of Object.entries(doc.props)) expectLocalized(prop.description, name)
    for (const [name, event] of Object.entries(doc.events)) expectLocalized(event.description, name)
    for (const example of doc.examples) expectLocalized(example.title, example.id)
  })

  it('n\'a que des exemples valides et différents des valeurs par défaut', () => {
    const ids = new Set<string>()
    for (const example of doc.examples) {
      expect(ids.has(example.id), example.id).toBe(false)
      ids.add(example.id)
      for (const [name, value] of Object.entries(example.props)) {
        const prop = doc.props[name]
        expect(prop, `${example.id}.${name}`).toBeDefined()
        expect(prop!.control, `${example.id}.${name}`).not.toBe(false)
        if (prop!.control === false) continue
        expect(sameValue(validValue(prop!.control, value), value), `${example.id}.${name}`).toBe(true)
        expect(isDefaultValue(prop!, value), `${example.id}.${name}`).toBe(false)
      }
    }
  })

  it('fait l\'aller-retour de chaque exemple par l\'adresse', () => {
    for (const example of doc.examples) {
      for (const [name, value] of Object.entries(example.props)) {
        const control = doc.props[name]!.control
        if (control === false) continue
        expect(fromQueryValue(control, toQueryValue(control, value)), `${example.id}.${name}`).toEqual(value)
      }
    }
  })
})
