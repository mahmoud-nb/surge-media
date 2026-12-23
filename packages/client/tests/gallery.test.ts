import { afterEach, describe, expect, it, vi } from 'vitest'
import { lockScroll } from '../src/ui/dialog'
import {
  clampIndex,
  galleryListStyle,
  lightboxFrameStyle,
  lightboxKeyStep,
  lightboxSizes,
  mediaAlt,
  mediaName,
  preloadLightboxImage,
  swipeStep,
} from '../src/ui/gallery'
import { displaySettings, projectSettings } from '../src/ui/settings'
import { thumbnailFrameStyle, thumbnailImageStyle, thumbnailSource } from '../src/ui/thumbnail'
import { BUILTIN_PRESETS } from '../src/urls/srcset'
import { audioMedia, imageMedia, videoMedia } from './fixtures'

const display = displaySettings(projectSettings(null), BUILTIN_PRESETS)

afterEach(() => vi.unstubAllGlobals())

describe('galerie', () => {
  it('nom d\'un média : titre, sinon fichier ; texte alternatif d\'abord sans texte à côté', () => {
    expect([mediaName(imageMedia), mediaAlt(imageMedia)]).toEqual(['Plage au crépuscule', 'Une plage au coucher du soleil'])
    expect(mediaAlt(videoMedia)).toBe('Visite')
    expect(mediaAlt({ altText: '', title: '', filename: 'IMG_1.jpg' })).toBe('IMG_1.jpg')
  })

  it('colonnes d\'au moins la taille voulue, jamais plus larges que l\'écran', () => {
    expect(galleryListStyle(200).gridTemplateColumns).toBe('repeat(auto-fill, minmax(min(100%, 200px), 1fr))')
  })

  it('place ramenée dans la liste, liste vide comprise', () => {
    expect([clampIndex(-1, 3), clampIndex(1, 3), clampIndex(9, 3), clampIndex(4, 0), clampIndex(Number.NaN, 3)]).toEqual([0, 1, 2, 0, 0])
  })
})

describe('vignette de la largeur de son conteneur', () => {
  it('images carrées aux largeurs utiles, taille d\'après la place réelle quand le navigateur sait la mesurer', () => {
    const set = thumbnailSource(imageMedia, 240, display, { fluid: true, lazy: true })
    expect(set.srcset?.split(', ').map(candidate => candidate.replace(/^.*\/(w_[^/]+)\/.* (\d+w)$/, '$1 $2')))
      .toEqual(['w_320,h_320 320w', 'w_480,h_480 480w', 'w_640,h_640 640w', 'w_768,h_768 768w', 'w_1024,h_1024 1024w'])
    expect(set.sizes).toBe('auto, (max-width: 480px) 100vw, 360px')
    // `auto` n'est permis qu'avec un chargement différé.
    expect(thumbnailSource(imageMedia, 240, display, { fluid: true }).sizes).toBe('(max-width: 480px) 100vw, 360px')
  })

  it('petite taille sans largeur par défaut utile, et projet limité aux préréglages', () => {
    expect(thumbnailSource(imageMedia, 60, display, { fluid: true }).srcset).toMatch(/w_60,h_60.* 60w, .*w_120,h_120.* 120w, .*w_180,h_180.* 180w$/)
    expect(thumbnailSource(imageMedia, 240, { ...display, policy: 'presets' }, { fluid: true }).src).toContain('/preview/')
  })

  it('image entière : le serveur ne recadre pas, le navigateur non plus', () => {
    expect(thumbnailSource(imageMedia, 160, display, { fit: 'contain' }).src).toContain('fit_inside')
    expect(thumbnailImageStyle(imageMedia, 'contain')).toEqual({ width: '100%', height: '100%', objectFit: 'contain' })
    expect(thumbnailFrameStyle(160)).toMatchObject({ width: '160px', height: '160px' })
    expect(thumbnailFrameStyle(160, true)).toMatchObject({ display: 'flex', width: '100%', aspectRatio: '1' })
  })
})

describe('visionneuse', () => {
  it('cadre : la place disponible, sans dépasser la taille du média ni changer ses proportions', () => {
    expect(lightboxFrameStyle(imageMedia).width).toBe('min(100cqw, 3000px, 149.25cqh)')
    expect(lightboxFrameStyle({ ...videoMedia, width: null, height: null }).width).toBe('min(100cqw, 1920px, 176.89cqh)')
    expect(lightboxFrameStyle({ ...videoMedia, width: null, height: null, poster: null }).width).toBe('100cqw')
    expect(lightboxFrameStyle(audioMedia).width).toBe('min(100cqw, 40rem)')
    expect(lightboxSizes(imageMedia)).toBe('min(100vw, 150vh)')
    expect(lightboxSizes({ width: null, height: null })).toBe('100vw')
  })

  it('flèches : précédent et suivant, sauf dans un lecteur ou avec une touche de modification', () => {
    const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
    const inside = { closest: () => ({}) } as unknown as EventTarget
    const outside = { closest: () => null } as unknown as EventTarget
    expect(lightboxKeyStep({ ...none, key: 'ArrowLeft', target: outside })).toBe(-1)
    expect(lightboxKeyStep({ ...none, key: 'ArrowRight', target: null })).toBe(1)
    expect(lightboxKeyStep({ ...none, key: 'ArrowRight', target: inside })).toBe(0)
    // Alt + flèche gauche : page précédente du navigateur.
    expect(lightboxKeyStep({ ...none, altKey: true, key: 'ArrowLeft', target: outside })).toBe(0)
    expect(lightboxKeyStep({ ...none, key: 'Enter', target: outside })).toBe(0)
  })

  it('glissement : horizontal et assez long', () => {
    const from = { clientX: 200, clientY: 200 }
    expect(swipeStep(from, { clientX: 120, clientY: 210 })).toBe(1)
    expect(swipeStep(from, { clientX: 280, clientY: 190 })).toBe(-1)
    expect(swipeStep(from, { clientX: 170, clientY: 200 })).toBe(0)
    expect(swipeStep(from, { clientX: 120, clientY: 260 })).toBe(0)
  })

  it('image voisine chargée d\'avance avec les adresses de l\'affichage ; ni vidéo, ni en économie de données', () => {
    const loaded: { src?: string, srcset?: string, sizes?: string }[] = []
    vi.stubGlobal('Image', function (this: object) { loaded.push(this) })
    vi.stubGlobal('navigator', {})
    preloadLightboxImage(imageMedia, display)
    preloadLightboxImage(videoMedia, display)
    preloadLightboxImage(undefined, display)
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toMatchObject({ sizes: 'min(100vw, 150vh)', srcset: expect.stringContaining('1920w') })
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    preloadLightboxImage(imageMedia, display)
    expect(loaded).toHaveLength(1)
  })
})

describe('défilement de la page', () => {
  it('arrêté par la première fenêtre, rétabli par la dernière, place de la barre de défilement gardée', () => {
    // Largeur utile de la page : la barre de défilement (`bar` pixels) disparaît avec `overflow: hidden`.
    const page = (bar: number) => {
      const style = { overflow: 'auto', paddingRight: '' }
      return { style, get clientWidth() { return style.overflow === 'hidden' ? 1015 : 1015 - bar } }
    }
    const root = page(15)
    const first = lockScroll(root)
    const second = lockScroll(root)
    expect(root.style).toEqual({ overflow: 'hidden', paddingRight: '15px' })
    first()
    first()
    expect(root.style.overflow).toBe('hidden')
    second()
    expect(root.style).toEqual({ overflow: 'auto', paddingRight: '' })
    // Sans barre visible (téléphone, page courte) : aucune place à garder.
    const short = page(0)
    const release = lockScroll(short)
    expect(short.style).toEqual({ overflow: 'hidden', paddingRight: '' })
    release()
    expect(short.style.overflow).toBe('auto')
  })
})
