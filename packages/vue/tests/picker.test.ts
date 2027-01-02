import type { Media, SurgeClient, UploadRules } from '@surge-media/client'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Component, h } from 'vue'
import { createSurgeMedia, SmMediaField, SmMediaPicker } from '../src'
import { all, button, click, fakeClient, image, images, one } from './fake-browse'

/** Sélecteur de médias et champ de formulaire (.claude/architecture-browse.md § 7.3), avec un client factice. */

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const RULES: UploadRules = {
  types: [
    { mimeType: 'image/png', extension: 'png', kind: 'image', maxSize: 1000, converted: false },
    { mimeType: 'video/mp4', extension: 'mp4', kind: 'video', maxSize: 5000, converted: false },
  ],
  remaining: null,
  resumable: { chunkSize: 16 * 1024 * 1024 },
  visibility: null,
  folderId: null,
}
const uploadClient = (options: Parameters<typeof fakeClient>[0] = {}) => fakeClient({ scopes: ['media:read', 'media:upload'], uploadRules: RULES, ...options })

/** Monté comme dans une application : `v-model` et `v-model:open` suivis, dans un formulaire. */
async function show(component: Component, props: Record<string, unknown>, client: SurgeClient, slots: Record<string, unknown> = {}) {
  const onSubmit = vi.fn((event: Event) => event.preventDefault())
  const follow = (name: string) => (value: unknown) => wrapper!.setProps({ [name]: value })
  wrapper = mount(component, {
    attachTo: document.body.appendChild(Object.assign(document.createElement('form'), { onsubmit: onSubmit })),
    props: { 'onUpdate:modelValue': follow('modelValue'), 'onUpdate:open': follow('open'), ...props },
    slots,
    global: { plugins: [createSurgeMedia({ client, loadProject: false })] },
  }) as VueWrapper
  await flushPromises()
  return { onSubmit }
}

const dialog = () => one<HTMLDialogElement>('dialog.sm-picker')
const checks = () => all<HTMLInputElement>('.sm-browser__item input[type="checkbox"]')
const tile = (name: string) => all<HTMLButtonElement>('button.sm-browser__choice').find(node => node.textContent!.includes(name))!
const tab = (name: string) => all('[role="tab"]').find(node => node.textContent!.trim() === name)!
const value = () => wrapper!.props('modelValue' as never) as unknown
const selected = () => (wrapper!.emitted('select') ?? []).map(([media]) => (media as Media[]).map(item => item.id))
const announced = () => one('.sm-picker > [role="status"]').textContent
const escape = async (target: HTMLElement = dialog()) => {
  target.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
  await flushPromises()
}
async function sendFile(name = 'neuve.png') {
  const input = one<HTMLInputElement>('.sm-uploader input[type="file"]')
  Object.defineProperty(input, 'files', { value: [new File(['x'], name, { type: 'image/png' })], configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

describe('SmMediaPicker : fenêtre', () => {
  it('fermée : rien n\'est lu ; un clic choisit et ferme, avec le média complet', async () => {
    const { client, list, authorization } = fakeClient()
    await show(SmMediaPicker, { accept: ['image'], query: { kind: ['image', 'video'] } }, client)
    expect(dialog().open).toBe(false)
    expect(authorization).not.toHaveBeenCalled()
    await wrapper!.setProps({ open: true })
    await flushPromises()
    expect(dialog().open).toBe(true)
    expect(document.getElementById(dialog().getAttribute('aria-labelledby')!)!.textContent!.trim()).toBe('Choisir un média')
    expect(list.mock.lastCall![0].kind).toEqual(['image'])
    expect(one('.sm-picker__footer')).toBeNull()
    await click(tile('Photo 2'))
    expect(value()).toBe('m2')
    expect(selected()).toEqual([['m2']])
    expect(dialog().open).toBe(false)
  })

  it('un seul : un clic sur le média déjà choisi le confirme, sans le retirer', async () => {
    const { client } = fakeClient()
    await show(SmMediaPicker, { open: true, modelValue: 'm2' }, client)
    expect(tile('Photo 2').getAttribute('aria-pressed')).toBe('true')
    await click(tile('Photo 2'))
    expect(value()).toBe('m2')
    expect(selected()).toEqual([])
    expect(dialog().open).toBe(false)
  })

  it('plusieurs : rien ne change avant « Ajouter » ; Annuler et Échap gardent la valeur', async () => {
    const { client } = fakeClient()
    await show(SmMediaPicker, { open: true, multiple: true, max: 2, modelValue: [] }, client)
    expect(button('Ajouter (0)').getAttribute('aria-disabled')).toBe('true')
    await click(button('Ajouter (0)'))
    expect(dialog().open).toBe(true)
    await click(checks()[2]!)
    await click(checks()[0]!)
    expect(one('.sm-picker__footer .sm-browser__count').textContent!.trim()).toBe('Médias choisis : 2 sur 2.')
    expect(one('.sm-browser__selection')).toBeNull()
    expect(value()).toEqual([])
    await escape()
    expect(dialog().open).toBe(false)
    expect(value()).toEqual([])

    await wrapper!.setProps({ open: true })
    await flushPromises()
    expect(checks().some(node => node.checked)).toBe(false)
    await click(checks()[2]!)
    await click(checks()[0]!)
    await click(checks()[1]!)
    expect(one('.sm-picker__message').textContent!.trim()).toBe('2 médias au plus : retirez-en un d\'abord.')
    await click(button('Ajouter (2)'))
    expect(value()).toEqual(['m3', 'm1'])
    expect(selected()).toEqual([['m3', 'm1']])
  })

  it('choix à modifier : « Valider », médias choisis seulement, tout désélectionner ; inchangé : aucun événement', async () => {
    const { client } = fakeClient()
    await show(SmMediaPicker, { open: true, multiple: true, modelValue: ['m1', 'm3'] }, client)
    await click(button('Valider (2)'))
    expect(dialog().open).toBe(false)
    expect(selected()).toEqual([])
    await wrapper!.setProps({ open: true })
    await flushPromises()
    await click(button('Voir seulement les médias choisis'))
    expect(checks()).toHaveLength(2)
    await click(button('Tout désélectionner'))
    expect(checks()).toHaveLength(3)
    await click(button('Valider (0)'))
    expect(value()).toEqual([])
    expect(selected()).toEqual([[]])
  })

  it('fermer un choix de fichier ou une fenêtre intérieure ne ferme pas le sélecteur ; formulaire jamais envoyé', async () => {
    const { client } = uploadClient()
    const { onSubmit } = await show(SmMediaPicker, { open: true, preview: true }, client)
    await click(tab('Envoyer'))
    const internal = all<HTMLInputElement>('.sm-picker input, .sm-picker select')
    expect(internal.length).toBeGreaterThan(3)
    expect(internal.filter(node => node.getAttribute('form') !== '')).toEqual([])
    expect(all<HTMLButtonElement>('.sm-picker button').filter(node => node.type !== 'button')).toEqual([])
    await escape(one('.sm-uploader input[type="file"]'))
    expect(dialog().open).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('SmMediaPicker : envoi', () => {
  it('onglet montré seulement si le jeton permet l\'envoi, ou retiré par l\'application', async () => {
    const read = fakeClient()
    await show(SmMediaPicker, { open: true }, read.client)
    expect(one('[role="tablist"]')).toBeNull()
    expect(one('[role="tabpanel"]')).toBeNull()
    wrapper!.unmount()
    await show(SmMediaPicker, { open: true, upload: false }, uploadClient().client)
    expect(one('[role="tablist"]')).toBeNull()
  })

  it('onglets : flèches, un seul dans l\'ordre de tabulation, chacun relié à son contenu', async () => {
    await show(SmMediaPicker, { open: true }, uploadClient().client)
    expect(tab('Médias').getAttribute('aria-selected')).toBe('true')
    expect(tab('Envoyer').tabIndex).toBe(-1)
    tab('Médias').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushPromises()
    expect(document.activeElement).toBe(tab('Envoyer'))
    expect(tab('Envoyer').getAttribute('aria-selected')).toBe('true')
    const panel = document.getElementById(tab('Envoyer').getAttribute('aria-controls')!)!
    expect(panel.querySelector('.sm-uploader')).not.toBeNull()
    expect(document.getElementById(tab('Médias').getAttribute('aria-controls')!)!.style.display).toBe('none')
  })

  it('plusieurs : le fichier va dans le dossier affiché, en tête de liste et déjà choisi ; `max` dit pourquoi non', async () => {
    const { client, upload, finishUpload } = uploadClient({ media: images(3).map(item => ({ ...item, folderId: 'f1' })) })
    await show(SmMediaPicker, { open: true, multiple: true, max: 2, modelValue: ['m1'], accept: ['image'], query: { visibility: 'private' } }, client)
    await click(button('Produits'))
    await click(tab('Envoyer'))
    expect(one<HTMLInputElement>('.sm-uploader input[type="file"]').accept).not.toContain('video')
    await sendFile()
    expect(upload.mock.lastCall![1]).toMatchObject({ folderId: 'f1', visibility: 'private' })
    finishUpload(image(9, { folderId: 'f1' }))
    await flushPromises()
    expect(one('.sm-picker__footer .sm-browser__count').textContent!.trim()).toBe('Médias choisis : 2 sur 2.')
    await sendFile('de-trop.png')
    finishUpload(image(10, { folderId: 'f1' }))
    await flushPromises()
    expect(announced()).toBe('2 médias au plus : retirez-en un d\'abord.')
    await click(tab('Médias'))
    expect(all('.sm-browser__item .sm-browser__name').map(node => node.textContent)).toEqual(['Photo 10', 'Photo 9', 'Photo 1', 'Photo 2', 'Photo 3'])
    expect(checks().map(node => node.checked)).toEqual([false, true, true, false, false])
    await click(button('Valider (2)'))
    expect(value()).toEqual(['m1', 'm9'])
    expect(dialog().open).toBe(false)
  })

  it('un seul : le fichier envoyé est choisi et la fenêtre se ferme', async () => {
    const { client, finishUpload } = uploadClient()
    await show(SmMediaPicker, { open: true }, client)
    await click(tab('Envoyer'))
    await sendFile()
    finishUpload(image(9))
    await flushPromises()
    expect(value()).toBe('m9')
    expect(selected()).toEqual([['m9']])
    expect(dialog().open).toBe(false)
  })

  it('envoi en cours : la première fermeture prévient, la seconde l\'interrompt', async () => {
    const { client } = uploadClient()
    await show(SmMediaPicker, { open: true, multiple: true, modelValue: ['m1'] }, client)
    await click(tab('Envoyer'))
    await sendFile()
    await escape()
    expect(dialog().open).toBe(true)
    expect(announced()).toBe('Un envoi est en cours : fermer de nouveau l\'interrompt.')
    await click(button('Annuler', one('.sm-picker__footer')))
    expect(dialog().open).toBe(false)
  })

  it('emplacement `upload` : réglages et écouteurs à passer à SmUploader', async () => {
    const upload = vi.fn(({ uploader }: { uploader: Record<string, unknown> }) => h('p', { id: 'envoi' }, String(uploader.multiple)))
    await show(SmMediaPicker, { open: true, multiple: true }, uploadClient().client, { upload })
    await click(tab('Envoyer'))
    expect(one('#envoi').textContent).toBe('true')
    expect(Object.keys(upload.mock.lastCall![0].uploader)).toEqual(['multiple', 'kinds', 'visibility', 'folderId', 'onUploaded', 'onChange'])
  })
})

it('SmMediaPicker dans la page : chaque choix est transmis aussitôt, sans bouton de validation', async () => {
  const { client } = fakeClient()
  await show(SmMediaPicker, { inline: true, multiple: true, label: 'Photos', modelValue: [] }, client)
  expect(one('dialog.sm-picker')).toBeNull()
  expect(one('.sm-picker--inline').getAttribute('aria-label')).toBe('Photos')
  await click(checks()[1]!)
  expect(value()).toEqual(['m2'])
  expect(selected()).toEqual([['m2']])
  expect(one('.sm-picker__footer')).toBeNull()
  expect(one('.sm-browser__selection')).not.toBeNull()
})

describe('SmMediaField', () => {
  const rows = () => all('.sm-media-field__item')
  const names = () => rows().map(row => row.querySelector('.sm-browser__name')!.textContent)
  const hidden = () => all<HTMLInputElement>('input[type="hidden"]').map(node => [node.name, node.value])
  const status = () => one('.sm-media-field > [role="status"]').textContent
  const opener = () => one<HTMLButtonElement>('.sm-media-field > button')
  const changes = () => (wrapper!.emitted('change') ?? []).map(([media]) => (media as Media[]).map(item => item.id))

  it('vide puis rempli par la fenêtre : média montré sans nouvelle lecture, champ masqué, événement', async () => {
    const { client, getMany, list } = fakeClient()
    await show(SmMediaField, { label: 'Image du produit', name: 'image', required: true, help: 'Fond clair.', error: 'Choisissez une image.' }, client)
    expect(list).not.toHaveBeenCalled()
    expect(getMany).not.toHaveBeenCalled()
    const group = one('.sm-media-field')
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Image du produit (obligatoire)')
    expect(opener().getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)!.textContent!.trim())).toEqual(['Fond clair.', 'Choisissez une image.'])
    expect(opener().textContent!.trim()).toBe('Choisir un média : Image du produit')
    expect(hidden()).toEqual([])
    await click(opener())
    expect(dialog().querySelector('.sm-dialog__title')!.textContent!.trim()).toBe('Image du produit')
    await click(tile('Photo 3'))
    expect(value()).toBe('m3')
    expect(names()).toEqual(['Photo 3'])
    expect(hidden()).toEqual([['image', 'm3']])
    expect(changes()).toEqual([['m3']])
    expect(getMany).not.toHaveBeenCalled()
    expect(opener().textContent).toContain('Changer de média')
    expect(all('[data-action="up"]')).toHaveLength(0)
  })

  it('ordre : boutons Monter et Descendre, focus gardé, place annoncée', async () => {
    const { client } = fakeClient()
    await show(SmMediaField, { label: 'Photos', name: 'photos', multiple: true, modelValue: ['m1', 'm2', 'm3'] }, client)
    expect(names()).toEqual(['Photo 1', 'Photo 2', 'Photo 3'])
    expect(button('Monter « Photo 1 »').getAttribute('aria-disabled')).toBe('true')
    await click(button('Monter « Photo 1 »'))
    expect(changes()).toEqual([])
    await click(button('Descendre « Photo 1 »'))
    expect(value()).toEqual(['m2', 'm1', 'm3'])
    expect(document.activeElement).toBe(button('Descendre « Photo 1 »'))
    expect(status()).toBe('« Photo 1 » : place 2 sur 3.')
    expect(hidden().map(([, id]) => id)).toEqual(['m2', 'm1', 'm3'])
  })

  it('retrait : focus sur la ligne suivante, puis la précédente, puis le bouton de choix', async () => {
    const { client } = fakeClient()
    await show(SmMediaField, { label: 'Photos', multiple: true, modelValue: ['m1', 'm2', 'm3'] }, client)
    await click(button('Retirer « Photo 2 »'))
    expect(document.activeElement).toBe(button('Retirer « Photo 3 »'))
    expect(status()).toBe('« Photo 2 » est retiré.')
    await click(button('Retirer « Photo 3 »'))
    expect(document.activeElement).toBe(button('Retirer « Photo 1 »'))
    await click(button('Retirer « Photo 1 »'))
    expect(document.activeElement).toBe(opener())
    expect(value()).toEqual([])
    expect(changes()).toEqual([['m1', 'm3'], ['m1'], []])
  })

  it('média introuvable gardé jusqu\'à son retrait ; valeur au-delà de `max` signalée', async () => {
    const { client } = fakeClient()
    await show(SmMediaField, { label: 'Photos', name: 'photos', multiple: true, max: 2, modelValue: ['m1', 'parti', 'm2'] }, client)
    expect(names()).toEqual(['Photo 1', 'Média introuvable', 'Photo 2'])
    expect(value()).toEqual(['m1', 'parti', 'm2'])
    expect(hidden()).toHaveLength(3)
    expect(one('.sm-field__error').textContent!.trim()).toBe('2 médias au plus : retirez-en 1.')
    await click(button('Retirer le média introuvable'))
    expect(value()).toEqual(['m1', 'm2'])
    expect(one('.sm-field__error')).toBeNull()
  })

  it('désactivé : ni choix, ni retrait, ni valeur envoyée ; `focus()` mène au bouton', async () => {
    const { client, observeView } = fakeClient()
    await show(SmMediaField, { label: 'Photo', name: 'photo', modelValue: 'm1', disabled: true }, client)
    expect(all<HTMLButtonElement>('.sm-media-field button').every(node => node.disabled)).toBe(true)
    expect(one<HTMLInputElement>('input[type="hidden"]').disabled).toBe(true)
    await wrapper!.setProps({ disabled: false })
    ;(wrapper!.vm as unknown as { focus: () => void }).focus()
    expect(document.activeElement).toBe(opener())
    expect(observeView).not.toHaveBeenCalled()
  })
})
