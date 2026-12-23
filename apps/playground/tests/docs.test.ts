import type { Media } from '@surge-media/client'
import { SmAudio, SmGallery, SmImage, SmLightbox, SmMedia, SmMediaBrowser, SmMediaField, SmMediaPicker, SmPicture, SmProcessingStatus, SmThumbnail, SmUploader, SmVideo } from '@surge-media/vue'
import { describe, expect, it } from 'vitest'
import type { Component } from 'vue'
import { DOCS, PAGE_COMPONENTS } from '../src/docs'
import { type ComponentDoc, findScenario, type Localized } from '../src/docs/schema'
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
  [SmVideo, DOCS['sm-video']!],
  [SmAudio, DOCS['sm-audio']!],
  [SmMedia, DOCS['sm-media']!],
  [SmThumbnail, DOCS['sm-thumbnail']!],
  [SmProcessingStatus, DOCS['sm-processing-status']!],
  [SmGallery, DOCS['sm-gallery']!],
  [SmLightbox, DOCS['sm-lightbox']!],
  [SmMediaBrowser as Component, DOCS['sm-media-browser']!],
  [SmMediaPicker as Component, DOCS['sm-media-picker']!],
  [SmMediaField as Component, DOCS['sm-media-field']!],
  [SmUploader, DOCS['sm-uploader']!],
]

const MEDIA: Media = {
  id: 'cmmedia1',
  projectId: 'cmproject1',
  kind: 'video',
  visibility: 'public',
  title: 'Plage',
  altText: null,
  filename: 'plage.mp4',
  mimeType: 'video/mp4',
  extension: 'mp4',
  size: 1000,
  width: 1280,
  height: 720,
  duration: 12,
  version: 1,
  folderId: null,
  tags: [],
  url: 'https://media.example.test/m/cmmedia1/v1/original/plage.mp4',
  sources: [{ url: 'https://media.example.test/m/cmmedia1/v1/h264/plage.mp4', type: 'video/mp4', width: 1280, height: 720, bitrate: null, size: 900, rendition: 'h264' }],
  streaming: null,
  previewUrl: null,
  urlTemplate: 'https://media.example.test/m/cmmedia1/v1/{transform}/plage.{format}',
  poster: null,
  textTracks: [],
  processing: null,
  focalPoint: null,
  placeholder: null,
  urlExpiresAt: null,
  sourceRef: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('fiches et pages', () => {
  it('chaque fiche est sur une page, une seule fois', () => {
    const slugs = Object.values(PAGE_COMPONENTS).flat()
    expect([...slugs].sort()).toEqual(Object.keys(DOCS).sort())
    expect(COMPONENTS.map(([, doc]) => doc.slug).sort()).toEqual(Object.keys(DOCS).sort())
  })
})

function runtimeProps(component: Component): Record<string, RuntimeProp> {
  // `defineModel` ajoute une prop interne par modèle (`openModifiers`).
  return Object.fromEntries(Object.entries((component as { props: Record<string, RuntimeProp> }).props).filter(([name]) => !name.endsWith('Modifiers')))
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
    for (const [name, slot] of Object.entries(doc.slots ?? {})) expectLocalized(slot.description, `emplacement ${name}`)
    for (const scenario of doc.scenarios ?? []) expectLocalized(scenario.title, scenario.id)
  })

  it('a des scénarios distincts qui ne changent que le média', () => {
    const ids = (doc.scenarios ?? []).map(scenario => scenario.id)
    expect(new Set(ids).size).toBe(ids.length)
    if (doc.defaultScenario) expect(ids).toContain(doc.defaultScenario)
    for (const example of doc.examples) if (example.scenario) expect(ids, example.id).toContain(example.scenario)
    for (const scenario of doc.scenarios ?? []) {
      const before = structuredClone(MEDIA)
      const after = scenario.apply(MEDIA)
      expect(MEDIA, scenario.id).toEqual(before)
      expect(after.id, scenario.id).toBe(MEDIA.id)
      expect(findScenario(doc, scenario.id)).toBe(scenario)
    }
    expect(findScenario(doc, 'unknown')).toBeNull()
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
