import { describe, expect, it } from 'vitest'
import { surgeImage } from '../src/integrations/core'
import * as astro from '../src/integrations/astro'
import * as next from '../src/integrations/next'
import * as nuxtImage from '../src/integrations/nuxt-image'
import { imagePlaceholderStyle } from '../src/ui/image'
import {
  placeholderColor,
  placeholderDataUrl,
  placeholderOpaque,
  placeholderStyle,
  resolvePlaceholderMode,
} from '../src/ui/placeholder'
import { cssText } from '../src/ui/styles'
import type { Media } from '../src/types'
import { imageMedia, videoMedia } from './fixtures'

/**
 * Aperçus pendant le chargement (architecture-integrations.md § 8, IN-3) : couleur moyenne, ThumbHash décodée,
 * style de fond, mode effectif, aides des intégrations.
 */

/** Valeur réelle calculée par le serveur (IN-2) sur une photo du jeu d'essai. */
const HASH = '1lkCBoCGhHkK0lfDSLhozlh4Rg0l8YY='
const opaque: Media = { ...imageMedia, placeholder: { thumbhash: HASH, color: '845731' } }
const transparent: Media = { ...imageMedia, placeholder: { thumbhash: HASH, color: null } }
const missing: Media = { ...imageMedia, placeholder: null }
/** Réponse d'un serveur antérieur à la 0.3.0 : pas de champ `placeholder`. */
const older = (({ placeholder: _placeholder, ...rest }) => rest)(imageMedia) as Media

describe('placeholderColor', () => {
  it('couleur `#rrggbb`, null sans aperçu, pour une image transparente ou une valeur invalide', () => {
    expect(placeholderColor(opaque)).toBe('#845731')
    expect(placeholderColor({ placeholder: { thumbhash: HASH, color: 'ABCDEF' } })).toBe('#abcdef')
    expect(placeholderColor(transparent)).toBeNull()
    expect(placeholderColor(missing)).toBeNull()
    expect(placeholderColor(older)).toBeNull()
    expect(placeholderColor({ placeholder: { thumbhash: HASH, color: 'red;background:url(x)' } })).toBeNull()
    expect(placeholderOpaque(opaque)).toBe(true)
    expect(placeholderOpaque(transparent)).toBe(false)
  })
})

describe('placeholderDataUrl', () => {
  it('PNG décodé, mis en cache par valeur ; null sans aperçu ou pour une valeur illisible', () => {
    const url = placeholderDataUrl(opaque)
    expect(url).toMatch(/^data:image\/png;base64,[\w+/]+=*$/)
    expect(url!.length).toBeLessThan(8000)
    expect(placeholderDataUrl({ ...opaque })).toBe(url)
    expect(placeholderDataUrl(missing)).toBeNull()
    expect(placeholderDataUrl(older)).toBeNull()
    expect(placeholderDataUrl({ placeholder: { thumbhash: '%%% pas du base64 %%%', color: null } })).toBeNull()
  })
})

describe('placeholderStyle', () => {
  it('`color` par défaut : fond uni ; rien pour une image transparente ou sans aperçu', () => {
    expect(placeholderStyle(opaque)).toEqual({ backgroundColor: '#845731' })
    expect(placeholderStyle(transparent)).toEqual({})
    expect(placeholderStyle(missing, 'thumbhash')).toEqual({})
    expect(placeholderStyle(opaque, 'none')).toEqual({})
  })

  it('`thumbhash` : image étirée, centrée sur le point d\'intérêt ; transparence gardée', () => {
    const style = placeholderStyle(opaque, 'thumbhash')
    expect(style.backgroundImage).toBe(`url("${placeholderDataUrl(opaque)}")`)
    expect(style).toMatchObject({ backgroundSize: 'cover', backgroundRepeat: 'no-repeat' })
    expect(style.backgroundColor).toBeUndefined()
    expect(placeholderStyle({ ...opaque, focalPoint: { x: 0.3, y: 0.6 } }, 'thumbhash').backgroundPosition).toBe('30% 60%')
    expect(placeholderStyle({ ...opaque, focalPoint: null }, 'thumbhash').backgroundPosition).toBe('50% 50%')
    expect(placeholderStyle(transparent, 'thumbhash').backgroundImage).toMatch(/^url\("data:image\/png/)
    // ThumbHash illisible : la couleur reste.
    expect(placeholderStyle({ ...opaque, placeholder: { thumbhash: '%%%', color: '845731' } }, 'thumbhash')).toEqual({ backgroundColor: '#845731' })
  })

  it('mode effectif : composant, puis réglage global, puis `color` ; valeur inconnue → `color`', () => {
    expect(resolvePlaceholderMode()).toBe('color')
    expect(resolvePlaceholderMode(undefined, 'thumbhash')).toBe('thumbhash')
    expect(resolvePlaceholderMode('none', 'thumbhash')).toBe('none')
    expect(resolvePlaceholderMode('blur')).toBe('color')
    expect(imagePlaceholderStyle(opaque, {}, { placeholder: 'none' })).toEqual({})
    expect(imagePlaceholderStyle(opaque, { placeholder: 'color' }, { placeholder: 'none' })).toEqual({ backgroundColor: '#845731' })
    expect(imagePlaceholderStyle(opaque, { aspect: '16/9' }, { placeholder: 'thumbhash' }).backgroundImage).toMatch(/^url\(/)
  })

  it('texte CSS (`cssText`) pour une page HTML', () => {
    expect(cssText(placeholderStyle(opaque))).toBe('background-color: #845731')
  })
})

describe('intégrations', () => {
  it('surgeImage : `style` seulement avec l\'option et pour une image opaque', () => {
    expect(surgeImage(opaque).style).toBeUndefined()
    expect(surgeImage(opaque, { placeholder: 'color' }).style).toBe('background-color: #845731')
    expect(surgeImage(opaque, { placeholder: 'thumbhash' }).style).toMatch(/^background-image: url\("data:image\/png;base64,.+"\); background-size: cover; background-position: 30% 60%; background-repeat: no-repeat$/)
    expect(surgeImage(opaque, { placeholder: 'none' }).style).toBeUndefined()
    expect(surgeImage(transparent, { placeholder: 'thumbhash' }).style).toBeUndefined()
    expect(surgeImage(missing, { placeholder: 'color' }).style).toBeUndefined()
    expect(surgeImage({ ...videoMedia, placeholder: null }, { placeholder: 'color' }).style).toBeUndefined()
  })

  it('surgeImage de `./next` : jamais de `style` texte, à étaler sur `<Image>` de React', () => {
    const props = next.surgeImage(opaque, { width: 800 })
    expect(props).not.toHaveProperty('style')
    expect(props).toEqual(surgeImage(opaque, { width: 800 }))
    // @ts-expect-error l'option `placeholder` n'existe pas avec Next.js (propriété `placeholder` de `<Image>`)
    expect(next.surgeImage(opaque, { placeholder: 'color' })).not.toHaveProperty('style')
  })

  it('aides d\'aperçu exportées par les trois sous-chemins', () => {
    for (const module of [next, nuxtImage, astro]) {
      expect(module.placeholderDataUrl).toBe(placeholderDataUrl)
      expect(module.placeholderColor).toBe(placeholderColor)
      expect(module.placeholderStyle).toBe(placeholderStyle)
    }
  })
})
