import { describe, expect, it, vi } from 'vitest'
import { attachHlsStreaming, type HlsConstructor, streamingPlayback, streamingUrl } from '../src/ui/streaming'
import { imageMedia, videoMedia } from './fixtures'

/**
 * Streaming adaptatif côté client (phase D4) : choix de la lecture (natif, hls.js, progressif) et rattachement
 * d'hls.js (chargé à la demande, détaché sur une erreur fatale, sous-titres de la liste ignorés).
 */

const BOTH = { native: true, mse: true }
const NATIVE = { native: true, mse: false }
const MSE = { native: false, mse: true }
const NONE = { native: false, mse: false }

describe('streamingPlayback', () => {
  it('sans streaming (image, vidéo courte, serveur antérieur) ou `off` : progressif', () => {
    expect(streamingUrl(imageMedia)).toBeNull()
    expect(streamingUrl({ streaming: undefined as never })).toBeNull()
    expect(streamingPlayback(imageMedia, 'auto', BOTH)).toBe('progressive')
    expect(streamingPlayback(videoMedia, 'off', BOTH)).toBe('progressive')
  })

  it('auto : natif d\'abord (Safari, Chrome récent), puis hls.js (Firefox), sinon progressif', () => {
    expect(streamingUrl(videoMedia)).toBe('https://media.example.com/m/cmvideo0001/v2/hls/master.m3u8')
    expect(streamingPlayback(videoMedia, 'auto', BOTH)).toBe('native')
    expect(streamingPlayback(videoMedia, 'auto', MSE)).toBe('hlsjs')
    expect(streamingPlayback(videoMedia, 'auto', NONE)).toBe('progressive')
  })

  it('native : jamais hls.js ; hlsjs : hls.js d\'abord, puis le natif', () => {
    expect(streamingPlayback(videoMedia, 'native', MSE)).toBe('progressive')
    expect(streamingPlayback(videoMedia, 'native', NATIVE)).toBe('native')
    expect(streamingPlayback(videoMedia, 'hlsjs', BOTH)).toBe('hlsjs')
    expect(streamingPlayback(videoMedia, 'hlsjs', NATIVE)).toBe('native')
    expect(streamingPlayback(videoMedia, 'hlsjs', NONE)).toBe('progressive')
  })
})

/** Faux hls.js : enregistre la configuration, les appels et les écouteurs. */
function fakeHls(supported = true) {
  const instances: { config: Record<string, unknown>, calls: string[], listeners: Map<string, (event: string, data: object) => void> }[] = []
  class Fake {
    static isSupported = () => supported
    static Events = { ERROR: 'hlsError' }
    calls: string[] = []
    listeners = new Map<string, (event: string, data: object) => void>()
    constructor(public config: Record<string, unknown> = {}) {
      instances.push(this)
    }

    loadSource(url: string) { this.calls.push(`load ${url}`) }
    attachMedia() { this.calls.push('attach') }
    on(event: string, listener: (event: string, data: object) => void) { this.listeners.set(event, listener) }
    destroy() { this.calls.push('destroy') }
  }
  return { Hls: Fake as unknown as HlsConstructor, instances }
}

describe('attachHlsStreaming', () => {
  const video = {} as HTMLMediaElement
  const url = 'https://media.example.com/m/cmvideo0001/v2/hls/master.m3u8?exp=1&kid=k&sig=s'

  it('charge hls.js, lit la liste principale, sous-titres de la liste toujours ignorés', async () => {
    const { Hls, instances } = fakeHls()
    const handle = await attachHlsStreaming(video, url, { loadHls: async () => Hls, hlsConfig: { enableWebVTT: true, maxBufferLength: 20 } })
    expect(handle).not.toBeNull()
    expect(instances[0]!.config).toEqual({ maxBufferLength: 20, enableWebVTT: false })
    expect(instances[0]!.calls).toEqual([`load ${url}`, 'attach'])
    handle!.detach()
    handle!.detach()
    expect(instances[0]!.calls.filter(call => call === 'destroy')).toHaveLength(1)
  })

  it('erreur fatale : détaché, puis `onFatal` ; erreur passagère : rien', async () => {
    const { Hls, instances } = fakeHls()
    const onFatal = vi.fn()
    await attachHlsStreaming(video, url, { loadHls: async () => Hls, onFatal })
    const listener = instances[0]!.listeners.get('hlsError')!
    listener('hlsError', { fatal: false, details: 'bufferStalledError' })
    expect(onFatal).not.toHaveBeenCalled()
    listener('hlsError', { fatal: true, type: 'networkError', details: 'fragLoadError' })
    listener('hlsError', { fatal: true, details: 'again' })
    expect(onFatal).toHaveBeenCalledTimes(1)
    expect(onFatal).toHaveBeenCalledWith('fragLoadError')
    expect(instances[0]!.calls).toContain('destroy')
  })

  it('hls.js introuvable ou sans Media Source Extensions : null (lecture progressive)', async () => {
    expect(await attachHlsStreaming(video, url, { loadHls: async () => { throw new Error('chunk') } })).toBeNull()
    const { Hls, instances } = fakeHls(false)
    expect(await attachHlsStreaming(video, url, { loadHls: async () => Hls })).toBeNull()
    expect(instances).toHaveLength(0)
  })
})
