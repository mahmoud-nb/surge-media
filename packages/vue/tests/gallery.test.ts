import type { Media, MediaListQuery, SurgeClient } from '@surge-media/client'
import { SurgeApiError } from '@surge-media/client'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createSurgeMedia, SmGallery, SmLightbox } from '../src'
import { audioMedia, imageMedia, videoMedia } from '../../client/tests/fixtures'

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('style')
  vi.restoreAllMocks()
})

function image(id: number): Media {
  return { ...imageMedia, id: `cmimage${String(id).padStart(4, '0')}`, title: `Photo ${id}`, altText: null }
}
const images = (count: number, from = 1) => Array.from({ length: count }, (_, index) => image(from + index))

/** Client factice : pages de `pageSize` médias parmi `all`. */
function fakeClient(all: Media[]) {
  const list = vi.fn(async (query: MediaListQuery) => {
    const start = Number(query.cursor ?? 0)
    const end = start + (query.limit ?? 24)
    return { items: all.slice(start, end), nextCursor: end < all.length ? String(end) : null, ...(query.withTotal ? { total: all.length } : {}) }
  })
  return { client: { media: { list, getMany: vi.fn(async () => []) } } as unknown as SurgeClient, list }
}

const plugin = (client?: SurgeClient) => ({ plugins: [createSurgeMedia({ client, loadProject: false })] })
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('.sm-gallery__open')]
const dialog = () => document.querySelector<HTMLDialogElement>('dialog')!
const button = (label: string) => dialog().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const position = () => dialog().querySelector('.sm-lightbox__position')?.textContent?.trim()
const announced = () => dialog().querySelector('[role="status"]')?.textContent
const arrow = (key: string, target: Element = dialog()) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

describe('SmGallery', () => {
  it('médias de l\'application : vignettes nommées, légendes facultatives, liste nommée', async () => {
    wrapper = mount(SmGallery, { attachTo: document.body, props: { media: [imageMedia, videoMedia, audioMedia], label: 'Séjour', captions: true } })
    expect(wrapper.find('ul').attributes('aria-label')).toBe('Séjour')
    expect(wrapper.findAll('.sm-gallery__open img').map(node => node.attributes('alt'))).toEqual(['Une plage au coucher du soleil', 'Visite', audioMedia.altText ?? audioMedia.title])
    expect(wrapper.findAll('.sm-gallery__caption').map(node => node.text())).toEqual([imageMedia.title, videoMedia.title, audioMedia.title])
    expect(wrapper.find('.sm-gallery__footer').exists()).toBe(false)
    await wrapper.setProps({ media: [] })
    expect(wrapper.text()).toBe('Aucun média à afficher.')
  })

  it('sans visionneuse : boutons seulement si l\'application écoute `open`', async () => {
    const onOpen = vi.fn()
    wrapper = mount(SmGallery, { attachTo: document.body, props: { media: images(2), lightbox: false, onOpen } })
    expect(dialog()).toBeNull()
    expect(tiles()[1]!.hasAttribute('aria-haspopup')).toBe(false)
    tiles()[1]!.click()
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: 'Photo 2' }), 1)
    wrapper.unmount()
    wrapper = mount(SmGallery, { attachTo: document.body, props: { media: images(2), lightbox: false } })
    expect(tiles()).toHaveLength(0)
    expect(wrapper.findAll('img')).toHaveLength(2)
  })

  it('liste du client : page suivante, focus sur le premier nouveau média, nombre annoncé', async () => {
    const { client, list } = fakeClient(images(5))
    wrapper = mount(SmGallery, { attachTo: document.body, props: { query: { kind: 'image' }, pageSize: 2 }, global: plugin(client) })
    expect(wrapper.text()).toContain('Chargement des médias…')
    await flushPromises()
    expect(list).toHaveBeenCalledWith({ kind: ['image'], limit: 2, withTotal: true }, expect.anything())
    expect(tiles()).toHaveLength(2)
    const footer = wrapper.find('.sm-gallery__footer')
    expect(footer.text()).toContain('Médias affichés : 2 sur 5.')
    await footer.find('button').trigger('click')
    await flushPromises()
    expect(tiles()).toHaveLength(4)
    expect(document.activeElement).toBe(tiles()[2])
    expect(wrapper.find('.sm-gallery > [role="status"]').text()).toBe('Médias affichés : 4 sur 5.')
    await footer.find('button').trigger('click')
    await flushPromises()
    expect(tiles()).toHaveLength(5)
    expect(wrapper.find('.sm-gallery__footer').exists()).toBe(false)
  })

  it('erreur : message, puis nouvel essai avec un bouton qui reste en place', async () => {
    const { client, list } = fakeClient(images(3))
    list.mockRejectedValueOnce(new SurgeApiError({ status: 403, code: 'FORBIDDEN' }))
    wrapper = mount(SmGallery, { attachTo: document.body, props: { query: {} }, global: plugin(client) })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).not.toBe('')
    expect(wrapper.text()).not.toContain('Aucun média')
    const retry = wrapper.find('.sm-gallery__button')
    expect(retry.text()).toBe('Réessayer')
    let answer!: () => void
    list.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve({ items: images(3), nextCursor: null, total: 3 }))))
    await retry.trigger('click')
    expect(retry.attributes('aria-disabled')).toBe('true')
    await retry.trigger('click')
    expect(list).toHaveBeenCalledTimes(2)
    answer()
    await flushPromises()
    expect(document.activeElement).toBe(tiles()[0])
  })

  it('ni médias ni filtres : attend, sans jamais lister tout le projet ; sans client : le dit', async () => {
    const { client, list } = fakeClient(images(3))
    wrapper = mount(SmGallery, { attachTo: document.body, global: plugin(client) })
    await flushPromises()
    expect(list).not.toHaveBeenCalled()
    expect(wrapper.text()).toBe('Chargement des médias…')
    await wrapper.setProps({ query: {} })
    await flushPromises()
    expect(tiles()).toHaveLength(3)
    wrapper.unmount()
    wrapper = mount(SmGallery, { attachTo: document.body, props: { query: {} } })
    expect(wrapper.text()).toBe('Les médias ne peuvent pas être affichés ici.')
  })

  it('fermeture : focus sur la vignette du dernier média vu', async () => {
    wrapper = mount(SmGallery, { attachTo: document.body, props: { media: images(4) } })
    tiles()[0]!.focus()
    tiles()[0]!.click()
    await nextTick()
    expect(dialog().open).toBe(true)
    expect(document.documentElement.style.overflow).toBe('hidden')
    arrow('ArrowRight')
    await nextTick()
    arrow('ArrowRight')
    await nextTick()
    button('Fermer').click()
    await flushPromises()
    expect(dialog().open).toBe(false)
    expect(document.documentElement.style.overflow).toBe('')
    expect(document.activeElement).toBe(tiles()[2])
  })

  it('visionneuse près de la fin des médias chargés : la page suivante arrive sans bouger le focus', async () => {
    const { client, list } = fakeClient(images(12))
    wrapper = mount(SmGallery, { attachTo: document.body, props: { query: {}, pageSize: 6 }, global: plugin(client) })
    await flushPromises()
    tiles()[0]!.click()
    await flushPromises()
    expect(position()).toBe('1 sur 12')
    // happy-dom ne place pas le focus dans la fenêtre ouverte, contrairement à un navigateur.
    button('Média suivant').focus()
    expect(list).toHaveBeenCalledTimes(1)
    for (let step = 0; step < 3; step++) {
      arrow('ArrowRight')
      await flushPromises()
    }
    expect(list).toHaveBeenCalledTimes(2)
    expect(tiles()).toHaveLength(12)
    expect(position()).toBe('4 sur 12')
    expect(document.activeElement).toBe(button('Média suivant'))
  })
})

describe('SmLightbox', () => {
  const media = [imageMedia, videoMedia, audioMedia]
  function open(props: Record<string, unknown> = {}) {
    wrapper = mount(SmLightbox, {
      attachTo: document.body,
      props: {
        'media': media,
        'open': true,
        'index': 0,
        'onUpdate:open': (value: boolean) => wrapper?.setProps({ open: value }),
        'onUpdate:index': (value: number) => wrapper?.setProps({ index: value }),
        ...props,
      },
    })
    return wrapper
  }

  it('un média à la fois ; position et nom annoncés aux changements, pas à l\'ouverture', async () => {
    const lightbox = open()
    await nextTick()
    expect(dialog().open).toBe(true)
    expect(dialog().getAttribute('aria-label')).toBe('Plage au crépuscule')
    expect([position(), announced()]).toEqual(['1 sur 3', ''])
    expect(lightbox.find('img').attributes()).toMatchObject({ loading: 'eager', fetchpriority: 'high', sizes: 'min(100vw, 150vh)' })
    button('Média suivant').click()
    await nextTick()
    expect(announced()).toBe('2 sur 3 : Visite')
    expect(dialog().getAttribute('aria-label')).toBe('Visite')
    expect(lightbox.find('img').exists()).toBe(false)
    expect(lightbox.find('video').exists()).toBe(true)
    button('Média suivant').click()
    await nextTick()
    expect(lightbox.find('video').exists()).toBe(false)
    expect(lightbox.find('audio').exists()).toBe(true)
  })

  it('aux deux bouts : bouton inactif mais atteignable, sans retour au début', async () => {
    const lightbox = open()
    await nextTick()
    expect(button('Média précédent').getAttribute('aria-disabled')).toBe('true')
    button('Média précédent').click()
    expect(lightbox.emitted('update:index')).toBeUndefined()
    await lightbox.setProps({ index: 2 })
    expect(button('Média suivant').getAttribute('aria-disabled')).toBe('true')
    await lightbox.setProps({ media: [imageMedia] })
    expect(position()).toBe('1 sur 1')
    expect(button('Média suivant')).toBeNull()
  })

  it('flèches laissées au lecteur qui a le focus', async () => {
    const lightbox = open({ index: 1 })
    await nextTick()
    arrow('ArrowRight', lightbox.find('video').element)
    expect(lightbox.emitted('update:index')).toBeUndefined()
    arrow('ArrowRight', button('Fermer'))
    expect(lightbox.emitted('update:index')).toEqual([[2]])
  })

  it('Échap et fermeture par le navigateur ; un `cancel` venu d\'un champ interne est ignoré', async () => {
    const lightbox = open()
    await nextTick()
    button('Fermer').dispatchEvent(new Event('cancel', { bubbles: true }))
    expect(lightbox.emitted('update:open')).toBeUndefined()
    const cancel = new Event('cancel', { cancelable: true })
    dialog().dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(lightbox.emitted('update:open')).toEqual([[false]])
    await nextTick()
    expect(dialog().open).toBe(false)
    expect(dialog().textContent).toBe('')
  })

  it('démontée ouverte : le défilement de la page est rétabli', async () => {
    const lightbox = open()
    await nextTick()
    expect(document.documentElement.style.overflow).toBe('hidden')
    lightbox.unmount()
    wrapper = null
    expect(document.documentElement.style.overflow).toBe('')
  })
})
