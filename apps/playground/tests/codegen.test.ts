// @vitest-environment happy-dom
import * as client from '@surge-media/client'
import { createSurgeMedia, SmImage, SmPicture } from '@surge-media/vue'
import { describe, expect, it } from 'vitest'
import { type Component, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { imageMedia } from '../../../packages/client/tests/fixtures'
import { CODE_TARGETS } from '../src/codegen'
import { clientRecipe } from '../src/codegen/client'
import { jsLiteral, vueAttribute } from '../src/codegen/format'
import type { CodeContext } from '../src/codegen/types'
import { DOCS } from '../src/docs'
import type { ComponentDoc } from '../src/docs/schema'
import { changedProps, type PropValues } from '../src/docs/values'

/**
 * Le code montré fait ce que montre l'aperçu (§ 4.5) : la partie « rendu » du code Client JavaScript, exécutée
 * dans happy-dom, produit les mêmes éléments et attributs que le composant Vue rendu avec les mêmes props.
 */
const settings = client.displaySettings(client.projectSettings(null), client.knownPresets(null))

function context(doc: ComponentDoc, props: PropValues, locale = 'en'): CodeContext {
  return {
    doc,
    props: changedProps(doc, props),
    mediaId: imageMedia.id,
    connection: { baseUrl: 'https://demo.usesurgemedia.com', projectId: 'cmplayground01', publishableKey: 'sm_pk_demo' },
    t: key => `${locale}:${key}`,
  }
}

function runClient(doc: ComponentDoc, props: PropValues): Element {
  const recipe = clientRecipe(context(doc, props))!
  const container = document.createElement('div')
  container.id = 'media'
  document.body.replaceChildren(container)
  const library = client as unknown as Record<string, unknown>
  // Le code généré est du TypeScript ; sa partie « rendu » n'a qu'une annotation : `as const`.
  new Function('media', 'settings', ...recipe.imports, recipe.render.replaceAll(' as const', ''))(
    imageMedia,
    settings,
    ...recipe.imports.map(name => library[name]),
  )
  return container.firstElementChild!
}

async function runVue(component: Component, props: PropValues): Promise<Element> {
  const app = createSSRApp({ render: () => h(component, { media: imageMedia, ...props }) })
  app.use(createSurgeMedia({}))
  const box = document.createElement('div')
  box.innerHTML = await renderToString(app)
  return box.firstElementChild!
}

/** Forme comparable d'un élément : balise, attributs triés, déclarations de style, enfants. */
function shape(element: Element): unknown {
  const style = (element as HTMLElement).style
  const declarations: string[] = []
  for (let index = 0; index < style.length; index++) {
    const name = style.item(index)
    declarations.push(`${name}: ${style.getPropertyValue(name)}`)
  }
  return {
    tag: element.tagName.toLowerCase(),
    attributes: [...element.attributes].filter(({ name }) => name !== 'style').map(({ name, value }) => `${name}=${value}`).sort(),
    style: declarations.sort(),
    children: [...element.children].map(shape),
  }
}

const IMAGE_CASES: PropValues[] = [
  {},
  { sizes: '100vw' },
  { aspect: '16/9', sizes: '(min-width: 960px) 50vw, 100vw' },
  { width: 320 },
  { width: 160, aspect: '1' },
  { width: 320, height: 200 },
  { preset: 'preview' },
  { presets: ['preview', 'full'] },
  { priority: true },
  { fetchpriority: 'low', loading: 'eager', decoding: 'sync' },
  { alt: 'Texte « choisi » d\'abord' },
  { decorative: true },
  { objectFit: 'cover', aspect: '1' },
  { format: 'avif', transform: { quality: 50, rotate: 90, flip: 'h' } },
  { widths: [480, 960], fit: 'contain', aspect: '1', transform: { background: 'ffffff' } },
]

const PICTURE_CASES: PropValues[] = [
  {},
  { sources: [{ media: '(max-width: 640px)', aspect: '1' }], sizes: '100vw' },
  { sources: [{ media: '(max-width: 480px)', aspect: '1', fit: 'contain' }, { media: '(max-width: 960px)', aspect: '4/3' }] },
  { formats: ['avif', 'jpeg'], sizes: '(min-width: 960px) 50vw, 100vw' },
  { priority: true, aspect: '21/9', width: 640 },
  { decorative: true, objectFit: 'contain' },
]

describe('même rendu : code Client JavaScript et composant Vue', () => {
  const smImage = DOCS['sm-image']!
  const smPicture = DOCS['sm-picture']!
  const imageCases = [...IMAGE_CASES, ...smImage.examples.map(example => example.props)]
  const pictureCases = [...PICTURE_CASES, ...smPicture.examples.map(example => example.props)]

  it.each(imageCases.map(props => [JSON.stringify(props), props]))('SmImage %s', async (_, props) => {
    expect(shape(runClient(smImage, props as PropValues))).toEqual(shape(await runVue(SmImage, props as PropValues)))
  })

  it.each(pictureCases.map(props => [JSON.stringify(props), props]))('SmPicture %s', async (_, props) => {
    expect(shape(runClient(smPicture, props as PropValues))).toEqual(shape(await runVue(SmPicture, props as PropValues)))
  })
})

describe('code généré', () => {
  const smImage = DOCS['sm-image']!
  const smPicture = DOCS['sm-picture']!
  const ready = CODE_TARGETS.filter(target => target.status === 'ready')

  it('n\'écrit que les props modifiées, sans clé secrète', () => {
    for (const target of ready) {
      const code = target.generate!(context(smImage, { loading: 'lazy', decoding: 'async', aspect: '16/9' }))!
      const all = [code.main.code, ...code.setup.map(block => block.code)].join('\n')
      expect(all, target.id).toContain('16/9')
      // Valeurs par défaut absentes des options (client) et des attributs (Vue).
      expect(all, target.id).not.toMatch(/loading: 'lazy'|loading="lazy"|decoding: |decoding="/)
      expect(all, target.id).not.toContain('sm_sk_')
      expect(all, target.id).toContain('sm_pk_demo')
      expect(all, target.id).toContain(imageMedia.id)
    }
  })

  it('reste stable (instantanés par cible)', () => {
    for (const target of ready) {
      for (const [doc, props] of [[smImage, { aspect: '16/9', sizes: '100vw', priority: true, objectFit: 'cover' }], [smPicture, smPicture.examples[0]!.props]] as const) {
        expect(target.generate!(context(doc, props, 'fr')), `${target.id} ${doc.name}`).toMatchSnapshot()
      }
    }
  })

  it('montre React et Svelte sans code', () => {
    expect(CODE_TARGETS.filter(target => target.status === 'soon').map(target => [target.id, target.generate])).toEqual([['react', undefined], ['svelte', undefined]])
  })
})

describe('mise en forme', () => {
  it('écrit des littéraux JavaScript sûrs', () => {
    expect(jsLiteral('l\'image\\')).toBe('\'l\\\'image\\\\\'')
    expect(jsLiteral([480, 960])).toBe('[480, 960]')
    expect(jsLiteral({ quality: 50 })).toBe('{ quality: 50 }')
  })

  it('échappe les attributs Vue', () => {
    expect(vueAttribute('alt', 'Un "titre" & plus')).toBe('alt="Un &quot;titre&quot; &amp; plus"')
    expect(vueAttribute('objectFit', 'cover')).toBe('object-fit="cover"')
    expect(vueAttribute('priority', true)).toBe('priority')
    expect(vueAttribute('decorative', false)).toBe(':decorative="false"')
    expect(vueAttribute('width', 320)).toBe(':width="320"')
    expect(vueAttribute('sources', [{ media: '(max-width: 640px)', aspect: '1' }])).toBe(':sources="[{ media: \'(max-width: 640px)\', aspect: \'1\' }]"')
  })
})
