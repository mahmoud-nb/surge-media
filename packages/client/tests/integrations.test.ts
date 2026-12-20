import { parseTransformation } from '#shared/utils/transforms'
import type { ImageProvider } from '@nuxt/image'
import type { ExternalImageService } from 'astro'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import astroService, { astroModifiers, type SurgeAstroTransform } from '../src/integrations/astro'
import {
  integrationFormat,
  parseSurgeSource,
  resetWarnings,
  snapWidth,
  surgeImage,
  surgeIntegrationUrl,
} from '../src/integrations/core'
import surgeLoader, { createSurgeLoader } from '../src/integrations/next'
import surgeMediaProvider, { nuxtImageModifiers } from '../src/integrations/nuxt-image'
import { widthCandidates } from '../src/urls/srcset'
import type { Media } from '../src/types'

/**
 * Intégrations de frameworks (architecture-integrations.md § 3 à 6) : lecture des sources, traduction des
 * paramètres, arrondi à l'échelle des largeurs, forme canonique du serveur, mêmes URL que `SmImage`.
 */

const ORIGIN = 'https://media.example.com'
const ID = 'ckm0a1b2c3d4e5f6'
const ORIGINAL = `${ORIGIN}/m/${ID}/v3/photo.jpg`
const TEMPLATE = `${ORIGIN}/m/${ID}/v3/{transform}/photo.{format}`
const SIGNED = `${TEMPLATE}?exp=1900000000&kid=k1&scope=derived&sig=abc`

const astroConfig = { service: { config: { baseURL: ORIGIN } } }

/** Segment de transformation d'une URL de dérivé. */
function segmentOf(url: string): string {
  return new URL(url).pathname.split('/')[4]!
}

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWarnings()
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
})

describe('parseSurgeSource', () => {
  it('reads a template, keeping the signature', () => {
    expect(parseSurgeSource(SIGNED)).toEqual({ template: SIGNED, id: ID, version: 3 })
  })

  it('reads an encoded template', () => {
    const encoded = `${ORIGIN}/m/${ID}/v3/%7Btransform%7D/photo.%7Bformat%7D`
    expect(parseSurgeSource(encoded)?.template).toBe(TEMPLATE)
  })

  it('reads an original URL', () => {
    expect(parseSurgeSource(ORIGINAL)?.template).toBe(TEMPLATE)
  })

  it('replaces the segment of a derivative URL', () => {
    expect(parseSurgeSource(`${ORIGIN}/m/${ID}/v3/w_800,q_70/photo.webp`)?.template).toBe(TEMPLATE)
    expect(parseSurgeSource(`${ORIGIN}/m/${ID}/v3/preview/photo.webp`)?.template).toBe(TEMPLATE)
  })

  it('completes a relative path with baseURL, or keeps it relative', () => {
    expect(parseSurgeSource(`/m/${ID}/v3/photo.jpg`, `${ORIGIN}/`)?.template).toBe(TEMPLATE)
    expect(parseSurgeSource(`/m/${ID}/v3/photo.jpg`)?.template).toBe(`/m/${ID}/v3/{transform}/photo.{format}`)
  })

  it('keeps a path prefix and drops the fragment', () => {
    expect(parseSurgeSource(`https://example.com/media/m/${ID}/v3/photo.jpg#top`)?.template)
      .toBe(`https://example.com/media/m/${ID}/v3/{transform}/photo.{format}`)
  })

  it('rejects other sources', () => {
    for (const src of [
      '/images/logo.png',
      'https://other.example.com/photo.jpg',
      `${ORIGIN}/m/${ID}/v3/tracks/abcdefgh12.vtt`,
      `${ORIGIN}/m/${ID}/v3/renditions/h264.mp4`,
      `${ORIGIN}/m/${ID}/v3/hls/master.m3u8`,
      `${ORIGIN}/m/short/v3/photo.jpg`,
      `${ORIGIN}/m/${ID}/3/photo.jpg`,
      `${ORIGIN}/m/${ID}/v3/a/b/photo.jpg`,
      'photo.jpg',
      '',
    ]) expect(parseSurgeSource(src), src).toBeNull()
  })
})

describe('snapWidth', () => {
  it('rounds up to the next step of the ladder', () => {
    expect(snapWidth(1)).toBe(320)
    expect(snapWidth(320)).toBe(320)
    expect(snapWidth(321)).toBe(480)
    expect(snapWidth(750)).toBe(768)
    expect(snapWidth(1080)).toBe(1280)
  })

  it('uses the largest step beyond the ladder', () => {
    expect(snapWidth(3840)).toBe(2560)
  })

  it('accepts another ladder, or none', () => {
    expect(snapWidth(500, [400, 800])).toBe(800)
    expect(snapWidth(523.6, false)).toBe(524)
    expect(snapWidth(5000, false)).toBe(4096)
    expect(snapWidth(3000, [1000, 3000], 2048)).toBe(2048)
  })
})

describe('surgeIntegrationUrl', () => {
  it('writes canonical segments the server accepts as they are', () => {
    const cases = [
      { width: 500 },
      { width: 500, height: 250 },
      { width: 800, height: 600, fit: 'contain' as const, background: '#FFF' },
      { width: 800, height: 600, gravity: 'attention' as const },
      { width: 1000, quality: 70 },
      { height: 300 },
      {},
    ]
    for (const modifiers of cases) {
      const segment = segmentOf(surgeIntegrationUrl(ORIGINAL, modifiers)!)
      if (segment === 'full') continue
      const parsed = parseTransformation(segment, { maxDimension: 4096 })
      expect(parsed.ok && parsed.canonical, JSON.stringify(modifiers)).toBe(segment)
    }
  })

  it('rounds the width up and keeps the ratio', () => {
    expect(surgeIntegrationUrl(ORIGINAL, { width: 500 })).toBe(`${ORIGIN}/m/${ID}/v3/w_640/photo.webp`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 500, height: 250 })).toBe(`${ORIGIN}/m/${ID}/v3/w_640,h_320/photo.webp`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 500 }, { widths: false })).toBe(`${ORIGIN}/m/${ID}/v3/w_500/photo.webp`)
  })

  it('translates the format', () => {
    expect(surgeIntegrationUrl(ORIGINAL, { width: 320, format: 'jpeg' })).toBe(`${ORIGIN}/m/${ID}/v3/w_320/photo.jpg`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 320, format: 'avif' })).toBe(`${ORIGIN}/m/${ID}/v3/w_320/photo.avif`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 320 }, { format: 'avif' })).toBe(`${ORIGIN}/m/${ID}/v3/w_320/photo.avif`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 320, format: 'gif' })).toBe(`${ORIGIN}/m/${ID}/v3/w_320/photo.webp`)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('uses a server preset in place of the other parameters', () => {
    expect(surgeIntegrationUrl(SIGNED, { width: 500, preset: 'preview' }))
      .toBe(`${ORIGIN}/m/${ID}/v3/preview/photo.webp?exp=1900000000&kid=k1&scope=derived&sig=abc`)
    expect(surgeIntegrationUrl(ORIGINAL, { width: 500, preset: 'Bad Name' })).toBe(`${ORIGIN}/m/${ID}/v3/w_640/photo.webp`)
  })

  it('ignores a background the server cannot read', () => {
    expect(surgeIntegrationUrl(ORIGINAL, { width: 320, height: 320, fit: 'contain', background: 'white' }))
      .toBe(`${ORIGIN}/m/${ID}/v3/w_320,h_320,fit_contain/photo.webp`)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('gives the same URLs as SmImage for the same widths', () => {
    const media = { kind: 'image', width: 4000, height: 3000, poster: null, urlTemplate: SIGNED } as Pick<Media, 'kind' | 'width' | 'height' | 'poster' | 'urlTemplate'>
    for (const candidate of widthCandidates(media, { format: 'webp' })) {
      expect(surgeIntegrationUrl(SIGNED, { width: Number.parseInt(candidate.descriptor) })).toBe(candidate.url)
    }
  })

  it('returns null for another source', () => {
    expect(surgeIntegrationUrl('/images/logo.png', { width: 320 })).toBeNull()
  })

  it('formats: jpeg is jpg, unknown is the fallback', () => {
    expect(integrationFormat('JPEG')).toBe('jpg')
    expect(integrationFormat(undefined, 'avif')).toBe('avif')
  })
})

describe('surgeImage', () => {
  const media = { url: ORIGINAL, urlTemplate: SIGNED, kind: 'image', width: 4000, height: 3000, poster: null, altText: 'A lake' } as const

  it('gives source, size and alternative text', () => {
    expect(surgeImage(media)).toEqual({ src: SIGNED, width: 4000, height: 3000, alt: 'A lake' })
    expect(surgeImage(media, { width: 800 })).toEqual({ src: SIGNED, width: 800, height: 600, alt: 'A lake' })
  })

  it('uses the poster of a video and the original without derivatives', () => {
    expect(surgeImage({ ...media, kind: 'video', width: 1920, height: 1080, poster: { url: 'p', width: 1280, height: 720, time: 0 } }))
      .toMatchObject({ width: 1280, height: 720 })
    expect(surgeImage({ ...media, kind: 'audio', urlTemplate: null, width: null, height: null, altText: null }))
      .toEqual({ src: ORIGINAL, alt: '' })
  })
})

describe('Nuxt Image provider', () => {
  const provider = surgeMediaProvider()

  it('has the shape of a Nuxt Image provider', () => {
    const typed: ImageProvider<Record<string, unknown>> = provider
    expect(typeof typed.getImage).toBe('function')
  })

  it('is memoised', () => {
    expect(surgeMediaProvider()).toBe(provider)
  })

  it('translates the modifiers', () => {
    const { url } = provider.getImage(ORIGINAL, { modifiers: { width: 600, height: 400, fit: 'inside', quality: '80', format: 'avif' } })
    expect(url).toBe(`${ORIGIN}/m/${ID}/v3/w_640,h_427,fit_inside,q_80/photo.avif`)
  })

  it('reads its options and custom modifiers', () => {
    const { url } = provider.getImage(`/m/${ID}/v3/photo.jpg`, {
      baseURL: ORIGIN,
      widths: [600, 1200],
      format: 'jpg',
      modifiers: { width: 500, height: 500, gravity: 'north' },
    })
    expect(url).toBe(`${ORIGIN}/m/${ID}/v3/w_600,h_600,g_north/photo.jpg`)
    expect(provider.getImage(ORIGINAL, { modifiers: { preset: 'preview' } }).url).toBe(`${ORIGIN}/m/${ID}/v3/preview/photo.webp`)
  })

  it('warns once about modifiers without an equivalent', () => {
    expect(nuxtImageModifiers({ width: 300, blur: 5 })).toEqual({ width: 300 })
    nuxtImageModifiers({ blur: 8 })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('renders another source unchanged', () => {
    expect(provider.getImage('/images/logo.png', { modifiers: { width: 300 } }).url).toBe('/images/logo.png')
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('Next.js loader', () => {
  it('rounds the width and omits the default quality', () => {
    expect(surgeLoader({ src: SIGNED, width: 750, quality: 75 }))
      .toBe(`${ORIGIN}/m/${ID}/v3/w_768/photo.webp?exp=1900000000&kid=k1&scope=derived&sig=abc`)
    expect(surgeLoader({ src: ORIGINAL, width: 1080, quality: 90 })).toBe(`${ORIGIN}/m/${ID}/v3/w_1280,q_90/photo.webp`)
    expect(surgeLoader({ src: ORIGINAL, width: 3840 })).toBe(`${ORIGIN}/m/${ID}/v3/w_2560/photo.webp`)
  })

  it('takes its options', () => {
    const loader = createSurgeLoader({ baseURL: ORIGIN, format: 'avif', defaultQuality: null })
    expect(loader({ src: `/m/${ID}/v3/photo.jpg`, width: 640, quality: 75 })).toBe(`${ORIGIN}/m/${ID}/v3/w_640,q_75/photo.avif`)
  })

  it('implements the width (Next.js checks it in development)', () => {
    expect(surgeLoader({ src: ORIGINAL, width: 400 })).not.toBe(surgeLoader({ src: ORIGINAL, width: 1000 }))
  })

  it('renders another source unchanged', () => {
    expect(surgeLoader({ src: '/logo.png', width: 640 })).toBe('/logo.png')
  })
})

describe('Astro image service', () => {
  it('has the shape of an Astro external image service', () => {
    // Vérifié par le typage (pnpm typecheck) : même forme que le type d'Astro, sans conversion.
    const service: ExternalImageService = astroService
    expect(typeof service.getURL).toBe('function')
  })

  it('validates and translates the options', () => {
    const options = astroService.validateOptions({ src: ORIGINAL, width: 799.6, height: 600, format: 'jpeg', layout: 'constrained' }, astroConfig)
    expect(options).toMatchObject({ width: 800, height: 600, format: 'jpg' })
    expect(options.layout).toBeUndefined()
    expect(astroService.getURL(options, astroConfig)).toBe(`${ORIGIN}/m/${ID}/v3/w_1024,h_768/photo.jpg`)
  })

  it('maps fit, position, quality and background', () => {
    expect(astroModifiers({ src: ORIGINAL, fit: 'scale-down', quality: 'high', position: 'top right', background: '#000000' }))
      .toMatchObject({ fit: 'inside', quality: 80, gravity: 'northeast', background: '#000000' })
    expect(astroModifiers({ src: ORIGINAL, fit: 'none', position: 'center top' })).not.toHaveProperty('fit')
    expect(astroModifiers({ src: ORIGINAL, position: 'center top' }).gravity).toBe('north')
    // Valeur imposée par Astro aux images `layout` : le point d'intérêt reste l'ancrage.
    expect(astroModifiers({ src: ORIGINAL, position: 'center' }).gravity).toBeUndefined()
    expect(astroModifiers({ src: ORIGINAL, position: 'center', gravity: 'center' }).gravity).toBe('center')
    expect(astroModifiers({ src: ORIGINAL, position: '30% 20%', gravity: 'attention' }).gravity).toBe('attention')
    expect(astroModifiers({ src: ORIGINAL, position: '30% 20%' }).gravity).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('builds a width srcset on the ladder, one entry per file', () => {
    const options = astroService.validateOptions({ src: SIGNED, width: 1200, height: 800, widths: [640, 750, 828, 1080, 1200, 2400, 3840] }, astroConfig)
    const srcset = astroService.getSrcSet(options, astroConfig)
    expect(srcset.map(value => value.descriptor)).toEqual(['640w', '768w', '1024w', '1280w', '2560w'])
    expect(srcset[1]!.transform).toMatchObject({ width: 768, height: 512 })
    expect(srcset[0]!.attributes).toEqual({ type: 'image/webp' })
    expect(astroService.getURL(srcset[1]!.transform, astroConfig)).toContain('/w_768,h_512/photo.webp?exp=')
  })

  it('builds a density srcset', () => {
    const options = astroService.validateOptions({ src: ORIGINAL, width: 400, densities: [1, '2x', 3] }, astroConfig)
    const srcset = astroService.getSrcSet(options, astroConfig)
    expect(srcset.map(value => [value.descriptor, value.transform.width])).toEqual([['1x', 480], ['2x', 1024], ['3x', 1280]])
  })

  it('keeps HTML attributes and drops service options', () => {
    const attributes = astroService.getHTMLAttributes({
      src: ORIGINAL,
      width: 800,
      height: 600,
      alt: 'A lake',
      class: 'hero',
      gravity: 'north',
      preset: 'card',
      quality: 70,
      loading: 'eager',
    } as SurgeAstroTransform, astroConfig)
    expect(attributes).toEqual({ width: 800, height: 600, alt: 'A lake', class: 'hero', loading: 'eager', decoding: 'async' })
  })

  it('renders other sources unchanged', () => {
    const local = { src: '/_astro/logo.hash.png', width: 200, height: 100, format: 'png' }
    expect(astroService.getURL(astroService.validateOptions({ src: local }, astroConfig), astroConfig)).toBe(local.src)
    expect(astroService.getURL({ src: 'https://other.example.com/a.jpg' }, astroConfig)).toBe('https://other.example.com/a.jpg')
    expect(astroService.getSrcSet({ src: 'https://other.example.com/a.jpg', widths: [640] }, astroConfig)).toEqual([])
  })
})
