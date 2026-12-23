import { describe, expect, it } from 'vitest'
import { createTranslate } from '../src/ui/i18n'
import { hasRunningUploads, pickerQuery, selectionCountText, selectionIds, selectionValue, withKnownMedia } from '../src/ui/picker'
import { imageMedia } from './fixtures'

/** Sélecteur et champ de formulaire sans framework (.claude/architecture-browse.md § 7.3). */

describe('valeur', () => {
  it('un identifiant ou une liste, dans les deux sens', () => {
    expect([selectionIds('m1'), selectionIds(['m2', 'm1']), selectionIds(null), selectionIds(undefined), selectionIds('')]).toEqual([['m1'], ['m2', 'm1'], [], [], []])
    expect([selectionValue(['m1'], false), selectionValue([], false), selectionValue(['m1'], true), selectionValue([], true)]).toEqual(['m1', null, ['m1'], []])
  })

  it('médias déjà connus joints à leurs identifiants, dans l\'ordre de la valeur', () => {
    expect(withKnownMedia(['m1', imageMedia.id], [imageMedia])).toEqual(['m1', imageMedia])
  })

  it('nombre de médias choisis, avec ou sans maximum', () => {
    expect(selectionCountText(2, undefined, createTranslate('fr'))).toBe('Médias choisis : 2.')
    expect(selectionCountText(2, 8, createTranslate('en'))).toBe('Selected media: 2 of 8.')
  })
})

describe('genres acceptés', () => {
  it('réduisent les filtres de l\'application sans jamais les élargir', () => {
    const query = { folder: 'f1' }
    expect(pickerQuery(query)).toBe(query)
    expect(pickerQuery(query, [])).toBe(query)
    expect(pickerQuery(query, ['image'])).toEqual({ folder: 'f1', kind: ['image'] })
    expect(pickerQuery({ kind: ['image', 'video'] }, ['video', 'audio'])).toEqual({ kind: ['video'] })
    expect(pickerQuery({ kind: 'image' }, ['image', 'video'])).toEqual({ kind: ['image'] })
  })

  it('sans genre commun, ce que le champ accepte l\'emporte', () => {
    expect(pickerQuery({ kind: 'audio' }, ['image'])).toEqual({ kind: ['image'] })
  })
})

it('envois en cours : en attente, en envoi ou affiche ; ni terminés, ni en échec', () => {
  expect(hasRunningUploads([{ status: 'queued' }])).toBe(true)
  expect(hasRunningUploads([{ status: 'done' }, { status: 'uploading' }])).toBe(true)
  expect(hasRunningUploads([{ status: 'poster' }])).toBe(true)
  expect(hasRunningUploads([{ status: 'done' }, { status: 'error' }, { status: 'canceled' }])).toBe(false)
})
