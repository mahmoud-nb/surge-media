import { describe, expect, it } from 'vitest'
import { en } from '../src/i18n/en'
import { fr } from '../src/i18n/fr'
import { translate } from '../src/i18n'

type Tree = { readonly [key: string]: string | Tree }

function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const result = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const path = `${prefix}${key}`
    if (typeof value === 'string') result.set(path, value)
    else for (const [child, text] of leaves(value, `${path}.`)) result.set(child, text)
  }
  return result
}

const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()

describe('catalogues de textes', () => {
  const french = leaves(fr)
  const english = leaves(en as Tree)

  it('ont les mêmes clés', () => {
    expect([...english.keys()].sort()).toEqual([...french.keys()].sort())
  })

  it('ont les mêmes paramètres et aucun texte vide', () => {
    for (const [key, text] of french) {
      expect(text.trim(), key).not.toBe('')
      expect(english.get(key)!.trim(), key).not.toBe('')
      expect(params(english.get(key)!), key).toEqual(params(text))
    }
  })

  it('n\'utilisent pas d\'apostrophe droite en anglais dans les phrases', () => {
    for (const [key, text] of english) expect(text.includes('\''), key).toBe(false)
  })
})

describe('translate', () => {
  it('remplace les paramètres et garde la clé inconnue', () => {
    expect(translate(fr, 'catalog.retryIn', { seconds: 5 })).toBe('Nouvel essai dans 5 s.')
    expect(translate(en, 'app.versionBadge', {})).toBe('v{version}')
    // @ts-expect-error clé inexistante
    expect(translate(fr, 'nope.missing')).toBe('nope.missing')
  })
})
