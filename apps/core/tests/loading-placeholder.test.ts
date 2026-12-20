import { describe, expect, it } from 'vitest'
import { loadingPlaceholderStyle } from '../app/composables/useLoadingPlaceholder'

/** Aperçu pendant le chargement des images de l'administration (architecture-integrations.md § 9, IN-3). */
describe('loadingPlaceholderStyle', () => {
  const placeholder = { thumbhash: '1lkCBoCGhHkK0lfDSLhozlh4Rg0l8YY=', color: '845731' }

  it('ThumbHash décodée, ajustée comme l\'image', () => {
    const contain = loadingPlaceholderStyle(placeholder, 'contain')
    expect(contain.backgroundImage).toMatch(/^url\("data:image\/png;base64,[\w+/]+=*"\)$/)
    expect(contain).toMatchObject({ backgroundSize: 'contain', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' })
    expect(loadingPlaceholderStyle(placeholder, 'cover').backgroundSize).toBe('cover')
    // Même valeur : même image (décodage mis en cache).
    expect(loadingPlaceholderStyle({ ...placeholder }, 'contain').backgroundImage).toBe(contain.backgroundImage)
  })

  it('ThumbHash illisible : couleur d\'une image opaque, sinon rien ; rien sans aperçu', () => {
    expect(loadingPlaceholderStyle({ thumbhash: '%%%', color: '845731' }, 'contain')).toEqual({ backgroundColor: '#845731' })
    expect(loadingPlaceholderStyle({ thumbhash: '%%%', color: null }, 'contain')).toEqual({})
    expect(loadingPlaceholderStyle({ thumbhash: '%%%', color: 'url(x)' }, 'contain')).toEqual({})
    expect(loadingPlaceholderStyle(null, 'contain')).toEqual({})
    expect(loadingPlaceholderStyle(undefined, 'cover')).toEqual({})
  })
})
