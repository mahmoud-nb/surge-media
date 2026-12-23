// @vitest-environment happy-dom
import * as client from '@surge-media/client'
import { createSurgeMedia, SmImage, SmPicture } from '@surge-media/vue'
import { describe, expect, it } from 'vitest'
import { type Component, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { audioMedia, imageMedia, videoMedia } from '../../../packages/client/tests/fixtures'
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

function context(doc: ComponentDoc, props: PropValues, locale: 'fr' | 'en' = 'en'): CodeContext {
  return {
    doc,
    locale,
    props: changedProps(doc, props),
    mediaId: imageMedia.id,
    connection: { baseUrl: 'https://demo.usesurgemedia.com', projectId: 'cmplayground01', publishableKey: 'sm_pk_demo' },
    t: key => `${locale}:${key}`,
  }
}

function runClient(doc: ComponentDoc, props: PropValues, media: client.Media = imageMedia): Element {
  const recipe = clientRecipe(context(doc, props))!
  const container = document.createElement('div')
  container.id = 'media'
  document.body.replaceChildren(container)
  const library = client as unknown as Record<string, unknown>
  // Le code généré est du TypeScript ; sa partie « rendu » n'a qu'une annotation : `as const`.
  new Function('media', 'settings', ...recipe.imports, recipe.render.replaceAll(' as const', ''))(
    media,
    settings,
    ...recipe.imports.map(name => library[name]),
  )
  return container.lastElementChild!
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
        expect(target.generate!(context(doc, props, 'fr'))).toMatchSnapshot(`${target.id} ${doc.name}`)
      }
      for (const doc of Object.values(DOCS).filter(item => item !== smImage && item !== smPicture)) {
        expect(target.generate!(context(doc, doc.examples[0]?.props ?? {}, 'fr'))).toMatchSnapshot(`${target.id} ${doc.name}`)
      }
    }
  })

  it('suit le média de chaque fiche (aucun, état du traitement) et son identifiant', () => {
    const vue = ready.find(target => target.id === 'vue')!
    const uploader = vue.generate!(context(DOCS['sm-uploader']!, {}))!
    expect(uploader.main.code).not.toContain('useMedia')
    expect(uploader.main.code).toContain('<SmUploader />')
    const upload = uploader.setup.map(block => block.code).join('\n')
    expect(upload).toContain('UPLOAD_SCOPES')
    expect(upload).toContain('/api/surge-media/upload-token')
    expect(upload).not.toContain('sm_pk_demo')
    expect(vue.generate!(context(DOCS['sm-processing-status']!, {}))!.main.code).toContain(':processing="media.processing"')
    // Pas d'équivalent sans framework pour l'envoi, les vignettes, l'état du traitement ni SmMedia.
    const js = ready.find(target => target.id === 'client')!
    for (const slug of ['sm-uploader', 'sm-thumbnail', 'sm-processing-status', 'sm-media']) {
      expect(js.generate!(context(DOCS[slug]!, {})), slug).toBeNull()
    }
  })

  it('SmMediaBrowser : `v-model` du bon type, portée d\'écriture seulement avec les actions sur les dossiers', () => {
    const vue = ready.find(target => target.id === 'vue')!
    const code = (props: Record<string, unknown>) => {
      const { main, setup } = vue.generate!(context(DOCS['sm-media-browser']!, props))!
      return { main: main.code, server: setup.at(-1)!.code }
    }
    expect(code({}).main).toContain('<SmMediaBrowser />')
    expect(code({}).main).not.toContain('ref')
    expect(code({ selection: 'single' }).main).toContain('const selected = ref<string | null>(null)')
    expect(code({ selection: 'multiple' }).main).toContain('v-model="selected"')
    expect(code({}).server).toContain('scopes: DISPLAY_SCOPES,\n    // folderId')
    expect(code({ folderActions: true }).server).toContain('scopes: [...DISPLAY_SCOPES, \'media:write\'],')
  })

  it('sélecteur et champ : valeur selon `multiple`, bouton d\'ouverture sauf dans la page, portée d\'envoi', () => {
    const vue = ready.find(target => target.id === 'vue')!
    const code = (slug: string, props: Record<string, unknown>) => {
      const { main, setup } = vue.generate!(context(DOCS[slug]!, props))!
      return { main: main.code, server: setup.at(-1)!.code }
    }
    const picker = code('sm-media-picker', { multiple: true, open: true })
    expect(picker.main).toContain('const selected = ref<string[]>([])\nconst open = ref(false)')
    expect(picker.main).toContain('@click="open = true"')
    expect(picker.main).toContain('<SmMediaPicker v-model="selected" v-model:open="open" multiple />')
    expect(picker.server).toContain('scopes: UPLOAD_SCOPES,\n    // folderId')
    expect(code('sm-media-picker', { inline: true }).main).not.toContain('open')
    const field = code('sm-media-field', { label: 'Photos', upload: false })
    expect(field.main).toContain('const selected = ref<string | null>(null)')
    expect(field.main).toContain('<SmMediaField v-model="selected" :upload="false" label="Photos" />')
    expect(field.server).toContain('scopes: DISPLAY_SCOPES,')
  })

  it('montre React et Svelte sans code', () => {
    expect(CODE_TARGETS.filter(target => target.status === 'soon').map(target => [target.id, target.generate])).toEqual([['react', undefined], ['svelte', undefined]])
  })
})

describe('recettes vidéo et audio (Client JavaScript)', () => {
  const smVideo = DOCS['sm-video']!
  const smAudio = DOCS['sm-audio']!

  it('construit le lecteur vidéo natif : HLS d\'abord, fichiers progressifs, affiche, pistes', () => {
    const video = runClient(smVideo, {}, videoMedia) as HTMLVideoElement
    expect(video.tagName).toBe('VIDEO')
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.getAttribute('preload')).toBe('metadata')
    // happy-dom ne reflète pas `poster` en attribut : propriété ou attribut.
    expect(video.poster || video.getAttribute('poster')).toContain('/w_1280/')
    const sources = [...video.querySelectorAll('source')].map(source => source.getAttribute('type'))
    const stream = client.streamingUrl(videoMedia)
    expect(sources).toEqual([...(stream ? [client.HLS_MIME_TYPE] : []), ...videoMedia.sources.map(source => source.type)])
    expect(video.querySelectorAll('track')).toHaveLength(videoMedia.textTracks.length)
    if (videoMedia.textTracks.length > 0 || stream) expect(video.getAttribute('crossorigin')).toBe('anonymous')
  })

  it('suit les props : ambiance, chargement différé, sans streaming ni affiche', () => {
    const ambient = runClient(smVideo, { ambient: true }, videoMedia) as HTMLVideoElement
    // Contrôles natifs gardés : la vidéo d'ambiance peut être mise en pause (WCAG 2.2.2).
    expect(ambient.hasAttribute('controls')).toBe(true)
    expect(ambient.muted && ambient.loop).toBe(true)
    const lazy = runClient(smVideo, { lazy: true, streaming: 'off', poster: false, tracks: false }, videoMedia)
    expect(lazy.getAttribute('preload')).toBe('none')
    expect((lazy as HTMLVideoElement).poster || lazy.getAttribute('poster')).toBeFalsy()
    expect(lazy.querySelector('source')?.getAttribute('type')).not.toBe(client.HLS_MIME_TYPE)
    expect(lazy.querySelectorAll('track')).toHaveLength(0)
  })

  it('construit le lecteur audio natif et sa pochette', () => {
    const audio = runClient(smAudio, { coverSize: 128 }, audioMedia)
    expect(audio.tagName).toBe('AUDIO')
    expect([...audio.querySelectorAll('source')].map(source => source.getAttribute('src'))).toEqual(client.audioSources(audioMedia).map(source => source.url))
    const cover = document.querySelector('#media img')
    expect(Boolean(cover)).toBe(Boolean(audioMedia.poster && audioMedia.urlTemplate))
    if (cover) expect(cover.getAttribute('width')).toBe('128')
  })
})

describe('statistiques allumées (option analytics, AN-3)', () => {
  const generate = (slug: string, props: PropValues, analytics: boolean) => {
    const target = (id: string) => CODE_TARGETS.find(item => item.id === id)!.generate!({ ...context(DOCS[slug]!, props), analytics })!
    return { vue: target('vue').setup.map(block => block.code).join('\n'), client: target('client').main.code }
  }

  it('ajoute analytics au plugin et au client, et les appels du signal au code sans framework', () => {
    const image = generate('sm-image', {}, true)
    expect(image.vue).toContain('  analytics: true, // en:code.comments.analytics')
    expect(image.client).toContain('  analytics: true, // en:code.comments.analytics')
    expect(image.client).toContain('client.analytics.observeView(img, media.id)')
    const video = generate('sm-video', {}, true).client
    expect(video).toContain('client.analytics.observeView(video, media.id)')
    expect(video).toContain('client.analytics.trackPlayback(video, media.id)')
    // Mode ambiance : vues seulement, comme SmVideo.
    expect(generate('sm-video', { ambient: true }, true).client).not.toContain('trackPlayback')
    expect(generate('sm-audio', {}, true).client).toContain('client.analytics.trackPlayback(audio, media.id)')
  })

  it('ne change rien statistiques coupées', () => {
    const image = generate('sm-image', {}, false)
    expect(image.vue).not.toContain('analytics')
    expect(image.client).not.toContain('analytics')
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
