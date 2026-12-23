import type { Media, SurgeClient } from '@surge-media/client'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createSurgeMedia, SmAudio, SmImage, SmProcessingStatus, SmVideo } from '../src'
import { audioMedia, imageMedia, videoMedia } from '../../client/tests/fixtures'
import { hlsInstances } from './fake-hls'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SmImage', () => {
  // happy-dom ne charge pas les images et les dit « complètes » : un navigateur les dit en cours de chargement.
  beforeEach(() => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
  })

  it('repli : dérivé → original → état d\'erreur avec le texte alternatif visible', async () => {
    const wrapper = mount(SmImage, { props: { media: imageMedia } })
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').attributes('src')).toBe(imageMedia.url)
    expect(wrapper.find('img').attributes('srcset')).toBeUndefined()
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    const frame = wrapper.find('.sm-image--error')
    expect(frame.attributes('role')).toBe('img')
    expect(frame.attributes('aria-label')).toBe(imageMedia.altText)
    expect(frame.text()).toBe(imageMedia.altText)
    expect(wrapper.emitted('error')).toEqual([['original'], ['error']])
  })

  it('erreur antérieure à l\'hydratation : repli seulement si decode() échoue (image réellement illisible)', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0)
    vi.spyOn(HTMLImageElement.prototype, 'currentSrc', 'get').mockReturnValue('https://media.example.com/m/x/v1/w_640/x.webp')
    const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
    const loaded = mount(SmImage, { props: { media: imageMedia } })
    await flushPromises()
    expect(loaded.find('img').classes()).not.toContain('sm-image--original')
    decode.mockRejectedValue(new Error('EncodingError'))
    const broken = mount(SmImage, { props: { media: imageMedia } })
    await flushPromises()
    expect(broken.find('img').classes()).toContain('sm-image--original')
    expect(broken.emitted('error')).toEqual([['original']])
  })

  it('avertit une fois en développement d\'une image sans texte alternatif', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const media = { ...imageMedia, id: 'cmnoalt0001', altText: null }
    mount(SmImage, { props: { media } })
    mount(SmImage, { props: { media } })
    mount(SmImage, { props: { media, decorative: true } })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('aperçu pendant le chargement : retiré au chargement, remis pour une nouvelle version', async () => {
    const wrapper = mount(SmImage, { props: { media: imageMedia } })
    expect(wrapper.find('img').attributes('style')).toContain('background-color: #845731')
    await wrapper.find('img').trigger('load')
    expect(wrapper.find('img').attributes('style')).not.toContain('background')
    expect(wrapper.emitted('load')).toHaveLength(1)
    await wrapper.setProps({ media: { ...imageMedia, version: imageMedia.version + 1 } })
    expect(wrapper.find('img').attributes('style')).toContain('background-color: #845731')
  })

  it('aperçu pendant le chargement : retiré dès le montage pour une image déjà chargée (rendu serveur, cache)', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1280)
    const wrapper = mount(SmImage, { props: { media: imageMedia } })
    return nextTick().then(() => {
      expect(wrapper.find('img').attributes('style') ?? '').not.toContain('background')
    })
  })

  it('aperçu : reste sur l\'original après une erreur du dérivé, jamais sur l\'état d\'erreur', async () => {
    const wrapper = mount(SmImage, { props: { media: imageMedia } })
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').attributes('style')).toContain('background-color: #845731')
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('.sm-image--error').attributes('style')).not.toContain('background')
  })

  it('recadrage CSS sur le point d\'intérêt', () => {
    const wrapper = mount(SmImage, { props: { media: imageMedia, objectFit: 'cover', aspect: 1 } })
    const style = wrapper.find('img').attributes('style')
    expect(style).toContain('object-fit: cover')
    // Point à 30 % de la largeur : le carré gardé touche le bord gauche.
    expect(style).toContain('object-position: 0% 50%')
  })
})

describe('SmProcessingStatus', () => {
  it('annonce les seules transitions (début, fin, échec)', async () => {
    const processing = ref<Media['processing']>({ status: 'pending', progress: null, error: null, updatedAt: '2026-10-15T10:00:00.000Z' })
    const wrapper = mount({ components: { SmProcessingStatus }, setup: () => ({ processing }), template: '<SmProcessingStatus :processing="processing" />' })
    const live = () => wrapper.find('[role="status"]').text()
    expect(live()).toBe('')
    processing.value = { status: 'processing', progress: 0.5, error: null, updatedAt: '2026-10-15T10:00:05.000Z' }
    await nextTick()
    expect(live()).toBe('Le traitement du média a commencé.')
    processing.value = { status: 'processing', progress: 0.7, error: null, updatedAt: '2026-10-15T10:00:10.000Z' }
    await nextTick()
    expect(live()).toBe('Le traitement du média a commencé.')
    processing.value = { status: 'ready', progress: null, error: null, updatedAt: '2026-10-15T10:00:15.000Z' }
    await nextTick()
    expect(live()).toBe('Le média est prêt.')
  })

  it('suit la langue du plugin (Ref)', async () => {
    const locale = ref('fr')
    const wrapper = mount(SmProcessingStatus, {
      props: { processing: { status: 'pending', progress: null, error: null, updatedAt: '2026-10-15T10:00:00.000Z' } },
      global: { plugins: [createSurgeMedia({ locale, messages: { de: { processing: { states: { pending: 'Wartet' } } } } })] },
    })
    expect(wrapper.text()).toContain('En attente de traitement')
    locale.value = 'en-US'
    await nextTick()
    expect(wrapper.text()).toContain('Waiting for processing')
    locale.value = 'de'
    await nextTick()
    expect(wrapper.text()).toContain('Wartet')
  })
})

/** Vidéo sans streaming (lecture progressive seule, comportement d'avant la phase D4). */
const progressiveVideo: Media = { ...videoMedia, streaming: null }

describe('SmVideo', () => {
  it('aperçu de l\'affiche en fond du lecteur, retiré au lancement de la lecture', async () => {
    const wrapper = mount(SmVideo, { props: { media: { ...videoMedia, placeholder: imageMedia.placeholder }, watch: false } })
    expect(wrapper.find('video').attributes('style')).toContain('background-color: #845731')
    await wrapper.find('video').trigger('play')
    expect(wrapper.find('video').attributes('style')).not.toContain('background')
  })

  it('mode ambiant : muet, en boucle, sans commandes, bouton pause nommé ; rien si les animations sont limitées', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    const reduced = mount(SmVideo, { props: { media: videoMedia, ambient: true }, attachTo: document.body })
    expect(play).not.toHaveBeenCalled()
    reduced.unmount()

    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(SmVideo, { props: { media: videoMedia, ambient: true }, attachTo: document.body })
    const video = wrapper.find('video')
    expect(play).toHaveBeenCalledTimes(1)
    expect(video.attributes('controls')).toBeUndefined()
    expect(video.attributes('loop')).toBeDefined()
    expect((video.element as HTMLVideoElement).muted).toBe(true)
    const toggle = wrapper.find('button.sm-video__toggle')
    expect(toggle.attributes('aria-label')).toBe('Lire la vidéo')
    await video.trigger('play')
    expect(toggle.attributes('aria-label')).toBe('Mettre la vidéo en pause')
    wrapper.unmount()
  })

  it('vidéo retenue par le serveur (503) : message, puis nouvel essai après Retry-After', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => new Response(null, { status: 503, headers: { 'retry-after': '6' } }))
    vi.stubGlobal('fetch', fetch)
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const wrapper = mount(SmVideo, { props: { media: progressiveVideo } })
    const sources = wrapper.findAll('source')
    await sources[0]!.trigger('error')
    expect(fetch).not.toHaveBeenCalled()
    await sources[1]!.trigger('error')
    await flushPromises()
    expect(fetch).toHaveBeenCalledWith(videoMedia.sources[0]!.url, { method: 'HEAD', cache: 'no-store' })
    expect(wrapper.find('[role="status"]').text()).toBe('Cette vidéo est en cours de préparation : nouvel essai dans quelques instants.')
    await vi.advanceTimersByTimeAsync(6000)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(load).toHaveBeenCalled()
  })

  it('source illisible : état « indisponible » et lien vers l\'original', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const wrapper = mount(SmVideo, { props: { media: progressiveVideo } })
    await wrapper.findAll('source')[1]!.trigger('error')
    await flushPromises()
    expect(wrapper.find('video').exists()).toBe(false)
    expect(wrapper.text()).toContain('Cette vidéo ne peut pas être lue ici.')
    expect(wrapper.find('a.sm-video__download').attributes('href')).toBe(videoMedia.url)
    expect(wrapper.emitted('error')).toHaveLength(1)
  })

  it('suit le traitement avec le client et affiche les sources dès qu\'elles existent', async () => {
    vi.useFakeTimers()
    const pending: Media = { ...videoMedia, sources: [], streaming: null, processing: { status: 'processing', progress: 0.5, error: null, updatedAt: '2026-10-15T10:00:00.000Z' } }
    const get = vi.fn(async () => progressiveVideo)
    const client = { media: { get }, project: vi.fn(), presets: vi.fn() } as unknown as SurgeClient
    const wrapper = mount(SmVideo, { props: { media: pending }, global: { plugins: [createSurgeMedia({ client, loadProject: false })] } })
    expect(wrapper.find('video').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(get).toHaveBeenCalledWith(videoMedia.id, expect.anything())
    expect(wrapper.findAll('source')).toHaveLength(2)
    expect(wrapper.emitted('update')).toEqual([[progressiveVideo]])
  })
})

// ─── Son et transcription (A1-4) ─────────────────────────────────────────────

describe('SmAudio', () => {
  // happy-dom rend un nouvel objet TextTrack à chaque lecture de `track` (un navigateur rend toujours le même) et
  // refuse le mode `hidden` : objet gardé par élément, mode `hidden` admis.
  beforeEach(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTrackElement.prototype, 'track')!
    const tracks = new WeakMap<HTMLTrackElement, TextTrack>()
    vi.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: HTMLTrackElement) {
      if (!tracks.has(this)) {
        const track = descriptor.get!.call(this) as TextTrack
        const symbol = Object.getOwnPropertySymbols(track).find(key => key.description === 'mode')!
        const store = track as unknown as Record<symbol, TextTrackMode>
        Object.defineProperty(track, 'mode', { configurable: true, get: () => store[symbol], set: (mode: TextTrackMode) => { store[symbol] = mode } })
        tracks.set(this, track)
      }
      return tracks.get(this)!
    })
  })

  /** Charge des répliques dans la piste `<track>` d'un identifiant, puis signale son chargement. */
  function loadTrack(audio: HTMLMediaElement, id: string, cues: [number, number, string][]) {
    const element = audio.querySelector<HTMLTrackElement>(`track[data-track-id="${id}"]`)!
    for (const [start, end, text] of cues) element.track.addCue(new VTTCue(start, end, text))
    element.dispatchEvent(new Event('load'))
    return element.track
  }

  function setActive(track: TextTrack, cues: TextTrackCue[]) {
    Object.defineProperty(track, 'activeCues', { configurable: true, get: () => cues })
    track.dispatchEvent(new Event('cuechange'))
  }

  it('transcription : piste en mode hidden, répliques en boutons, réplique en cours, clic sans lecture, changement de piste', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const wrapper = mount(SmAudio, { props: { media: audioMedia }, attachTo: document.body })
    const audio = wrapper.find('audio').element as HTMLAudioElement
    await nextTick()
    expect(wrapper.find('.sm-audio__state').text()).toBe('Chargement de la transcription…')
    const captions = loadTrack(audio, 'cmtrack0002', [[0, 9, '<v Marie>Bonjour à tous'], [9, 12.5, 'Merci d\'être là'], [12.5, 20, '<v Paul>Commençons']])
    await nextTick()
    expect(captions.mode).toBe('hidden')
    expect(audio.querySelector<HTMLTrackElement>('track[data-track-id="cmtrack0003"]')!.track.mode).toBe('disabled')
    const buttons = wrapper.findAll('button.sm-audio__cue')
    expect(buttons).toHaveLength(3)
    // Espaces entre le texte réservé aux lecteurs d'écran, l'intervenant et la réplique (nom accessible lisible).
    expect(buttons[0]!.find('.sm-audio__text').text()).toMatch(/^Écouter à partir de 0\sseconde : +Marie : +\S/)
    expect(buttons[0]!.text()).toContain('Bonjour à tous')
    expect(buttons[2]!.find('.sm-audio__time').text()).toBe('0:12')
    // Langue de la piste sur le texte seulement (« Écouter à partir de… » reste dans la langue de la page).
    expect(wrapper.find('ol').attributes('lang')).toBeUndefined()
    expect(buttons[0]!.find('[lang]').attributes('lang')).toBe('fr')
    // happy-dom garde les balises dans getCueAsHTML() (un navigateur les interprète).
    expect(buttons[0]!.find('[lang]').text()).toContain('Bonjour à tous')

    // Limite exacte (9 s) : la réplique qui commence l'emporte.
    setActive(captions, [captions.cues![0]!, captions.cues![1]!])
    await nextTick()
    expect(wrapper.findAll('button.sm-audio__cue').map(button => button.attributes('aria-current'))).toEqual([undefined, 'true', undefined])

    await buttons[2]!.trigger('click')
    expect(audio.currentTime).toBe(12.5)
    expect(play).not.toHaveBeenCalled()

    // Traduction choisie : seule elle est chargée, la transcription est désactivée.
    await wrapper.find('select').setValue('cmtrack0003')
    await nextTick()
    const subtitles = loadTrack(audio, 'cmtrack0003', [[0, 9, 'Hello everyone']])
    await nextTick()
    expect([captions.mode, subtitles.mode]).toEqual(['disabled', 'hidden'])
    expect(wrapper.findAll('button.sm-audio__cue')).toHaveLength(1)
    expect(wrapper.find('button.sm-audio__cue [lang]').attributes('lang')).toBe('en')
    expect(wrapper.find('a.sm-audio__download').attributes('href')).toBe(audioMedia.textTracks[1]!.url)
    wrapper.unmount()
  })

  it('piste illisible : message ; sans piste de transcription : ni transcription ni crossorigin', async () => {
    const wrapper = mount(SmAudio, { props: { media: audioMedia }, attachTo: document.body })
    await nextTick()
    wrapper.find('track[data-track-id="cmtrack0002"]').element.dispatchEvent(new Event('error'))
    await nextTick()
    expect(wrapper.find('.sm-audio__state').text()).toBe('La transcription n\'a pas pu être chargée.')
    wrapper.unmount()

    const bare = mount(SmAudio, { props: { media: { ...audioMedia, textTracks: [] } } })
    expect(bare.find('details').exists()).toBe(false)
    expect(bare.find('audio').attributes('crossorigin')).toBeUndefined()
    const hidden = mount(SmAudio, { props: { media: audioMedia, transcript: false } })
    expect(hidden.find('details').exists()).toBe(false)
    expect(hidden.findAll('track')).toHaveLength(3)
  })

  it('source illisible : état « indisponible » et lien vers l\'original', async () => {
    const wrapper = mount(SmAudio, { props: { media: audioMedia } })
    await wrapper.find('source').trigger('error')
    expect(wrapper.find('audio').exists()).toBe(false)
    expect(wrapper.text()).toContain('Ce son ne peut pas être lu ici.')
    expect(wrapper.find('a.sm-audio__original').attributes('href')).toBe(audioMedia.url)
    expect(wrapper.emitted('error')).toHaveLength(1)
  })

  // ─── Conversion par le serveur (core 0.5.0, audio A2) ───
  const original = audioMedia.sources[0]!
  const aac = { ...original, url: 'https://media.example.com/m/cmaudio0001/v1/renditions/aac.m4a', type: 'audio/mp4; codecs="mp4a.40.2"', rendition: 'aac' as const }
  const processing = (status: 'pending' | 'processing' | 'ready' | 'failed', extra: Partial<NonNullable<Media['processing']>> = {}) =>
    ({ status, progress: null, error: null, updatedAt: '2026-12-23T10:00:00.000Z', ...extra })
  function mountWithClient(media: Media, get: () => Promise<Media>) {
    const client = { media: { get }, project: vi.fn(), presets: vi.fn() } as unknown as SurgeClient
    return mount(SmAudio, { props: { media }, global: { plugins: [createSurgeMedia({ client, loadProject: false })] } })
  }

  it('format converti : message et état en attendant, puis lecteur dès que la version AAC existe', async () => {
    vi.useFakeTimers()
    const pending: Media = { ...audioMedia, mimeType: 'audio/aiff', sources: [], poster: null, urlTemplate: null, processing: processing('pending') }
    const ready: Media = { ...audioMedia, mimeType: 'audio/aiff', sources: [aac], processing: processing('ready') }
    const get = vi.fn(async () => ready)
    const wrapper = mountWithClient(pending, get)
    expect(wrapper.find('audio').exists()).toBe(false)
    expect(wrapper.find('.sm-audio__message').text()).toBe('Ce son sera lisible ici dès que sa version compatible sera prête.')
    expect(wrapper.find('.sm-status').text()).toContain('En attente de traitement')
    expect(wrapper.find('a.sm-audio__original').attributes('href')).toBe(audioMedia.url)
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(wrapper.findAll('source').map(source => source.attributes('src'))).toEqual([aac.url])
    // La pochette extraite par la conversion et la transcription arrivent avec le lecteur.
    expect(wrapper.find('img.sm-audio__cover').exists()).toBe(true)
    expect(wrapper.find('.sm-audio__empty').exists()).toBe(false)
    expect(wrapper.find('details').exists()).toBe(true)
    expect(wrapper.emitted('update')).toEqual([[ready]])
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('original que ce navigateur ne lit pas : en préparation, puis nouvel essai avec la version AAC', async () => {
    vi.useFakeTimers()
    const pending: Media = { ...audioMedia, processing: processing('processing', { progress: 0.5 }) }
    const renewed: Media = { ...pending, sources: [{ ...original, url: `${original.url}?sig=2` }], processing: processing('processing', { progress: 0.8 }) }
    const answers = [renewed, { ...audioMedia, sources: [aac, original], processing: processing('ready') }]
    const wrapper = mountWithClient(pending, async () => answers.shift()!)
    expect(wrapper.find('audio').exists()).toBe(true)
    await wrapper.find('source').trigger('error')
    expect(wrapper.find('.sm-audio__message').text()).toBe('Ce son sera lisible ici dès que sa version compatible sera prête.')
    // Lien signé renouvelé, même fichier : pas de nouvel essai.
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(wrapper.find('audio').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(wrapper.findAll('source').map(source => source.attributes('src'))).toEqual([aac.url, original.url])
  })

  it('conversion en échec : raison et lien vers l\'original ; sans suivi, aucune relecture', async () => {
    vi.useFakeTimers()
    const failed: Media = { ...audioMedia, sources: [], processing: processing('failed', { error: 'NO_AUDIO_TRACK' }) }
    const wrapper = mount(SmAudio, { props: { media: failed } })
    expect(wrapper.find('audio').exists()).toBe(false)
    expect(wrapper.text()).toContain('Ce son ne peut pas être lu ici.')
    expect(wrapper.text()).toContain('Le fichier ne contient aucun son lisible.')

    const get = vi.fn(async () => audioMedia)
    const still = mountWithClient({ ...audioMedia, sources: [], processing: processing('pending') }, get)
    await still.setProps({ watch: false })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(get).not.toHaveBeenCalled()
  })
})

// ─── Streaming adaptatif (phase D4) ──────────────────────────────────────────

describe('SmVideo : streaming adaptatif', () => {
  afterEach(() => {
    hlsInstances.length = 0
  })

  it('lecture native (Safari, Chrome récent) : liste principale en premier <source>, sans hls.js', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type => (type === 'application/vnd.apple.mpegurl' ? 'maybe' : ''))
    const wrapper = mount(SmVideo, { props: { media: videoMedia } })
    await flushPromises()
    const sources = wrapper.findAll('source')
    expect(sources.map(source => source.attributes('type'))).toEqual(['application/vnd.apple.mpegurl', videoMedia.sources[0]!.type, videoMedia.sources[1]!.type])
    expect(sources[0]!.attributes('src')).toBe(videoMedia.streaming!.hls.url)
    expect(wrapper.find('video').attributes('crossorigin')).toBe('anonymous')
    expect(hlsInstances).toHaveLength(0)
  })

  it('sans lecture native (Firefox) : hls.js chargé à la demande, puis détaché au démontage', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    vi.stubGlobal('MediaSource', function MediaSource() {})
    const wrapper = mount(SmVideo, { props: { media: videoMedia } })
    await flushPromises()
    expect(hlsInstances).toHaveLength(1)
    expect(hlsInstances[0]!.config).toMatchObject({ enableWebVTT: false })
    expect(hlsInstances[0]!.calls).toEqual([`load ${videoMedia.streaming!.hls.url}`, 'attach'])
    // hls.js tient le lecteur : plus de <source> HLS ; les sources progressives et les pistes restent.
    expect(wrapper.findAll('source').map(source => source.attributes('type'))).toEqual(videoMedia.sources.map(source => source.type))
    expect(wrapper.findAll('track')).toHaveLength(1)
    wrapper.unmount()
    expect(hlsInstances[0]!.calls).toContain('destroy')
  })

  it('erreur fatale de hls.js : retour aux sources progressives', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    vi.stubGlobal('MediaSource', function MediaSource() {})
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const wrapper = mount(SmVideo, { props: { media: videoMedia } })
    await flushPromises()
    hlsInstances[0]!.fail()
    await flushPromises()
    expect(hlsInstances[0]!.calls).toContain('destroy')
    expect(wrapper.findAll('source').map(source => source.attributes('type'))).toEqual(videoMedia.sources.map(source => source.type))
    expect(load).toHaveBeenCalled()
  })

  it('streaming: off, ou navigateur sans HLS ni Media Source Extensions : lecture progressive', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    const off = mount(SmVideo, { props: { media: videoMedia, streaming: 'off' } })
    await flushPromises()
    expect(off.findAll('source')).toHaveLength(2)
    const none = mount(SmVideo, { props: { media: videoMedia } })
    await flushPromises()
    expect(hlsInstances).toHaveLength(0)
    // Le <source> HLS reste : un navigateur qui ne le lit pas passe aux suivants.
    expect(none.findAll('source')[0]!.attributes('type')).toBe('application/vnd.apple.mpegurl')
  })
})

// ─── Signal des composants (core 0.4.0) ──────────────────────────────────────

describe('signal des composants', () => {
  function signalClient() {
    const stops = { view: vi.fn(), playback: vi.fn() }
    const analytics = {
      enabled: true,
      views: true,
      playback: true,
      observeView: vi.fn(() => stops.view),
      trackPlayback: vi.fn(() => stops.playback),
    }
    const client = { analytics, media: { get: vi.fn() }, project: vi.fn(), presets: vi.fn() } as unknown as SurgeClient
    return { client, analytics, stops, plugins: [createSurgeMedia({ client, loadProject: false })] }
  }

  beforeEach(() => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
  })

  it('image : vue de l\'élément affiché (dérivé puis original), arrêtée au démontage', async () => {
    const { analytics, stops, plugins } = signalClient()
    const wrapper = mount(SmImage, { props: { media: imageMedia }, global: { plugins } })
    await nextTick()
    expect(analytics.observeView).toHaveBeenCalledWith(wrapper.find('img').element, imageMedia.id)
    await wrapper.find('img').trigger('error')
    await nextTick()
    expect(stops.view).toHaveBeenCalledTimes(1)
    expect(analytics.observeView).toHaveBeenLastCalledWith(wrapper.find('img.sm-image--original').element, imageMedia.id)
    wrapper.unmount()
    expect(stops.view).toHaveBeenCalledTimes(2)
  })

  it('vidéo : vue et lecture du lecteur ; mode ambiance : vue seulement', async () => {
    const { analytics, stops, plugins } = signalClient()
    const wrapper = mount(SmVideo, { props: { media: progressiveVideo }, global: { plugins } })
    await nextTick()
    const element = wrapper.find('video').element
    expect(analytics.observeView).toHaveBeenCalledWith(element, videoMedia.id)
    expect(analytics.trackPlayback).toHaveBeenCalledWith(element, videoMedia.id)
    wrapper.unmount()
    expect(stops.playback).toHaveBeenCalledTimes(1)

    const ambient = signalClient()
    mount(SmVideo, { props: { media: progressiveVideo, ambient: true }, global: { plugins: ambient.plugins } })
    await nextTick()
    expect(ambient.analytics.observeView).toHaveBeenCalledTimes(1)
    expect(ambient.analytics.trackPlayback).not.toHaveBeenCalled()
  })

  it('son : vue et lecture du lecteur ; sans l\'option : rien', async () => {
    const { analytics, plugins } = signalClient()
    const wrapper = mount(SmAudio, { props: { media: audioMedia }, global: { plugins } })
    await nextTick()
    expect(analytics.trackPlayback).toHaveBeenCalledWith(wrapper.find('audio').element, audioMedia.id)

    const disabled = signalClient()
    disabled.analytics.enabled = false
    mount(SmAudio, { props: { media: audioMedia }, global: { plugins: disabled.plugins } })
    await nextTick()
    expect(disabled.analytics.observeView).not.toHaveBeenCalled()
    expect(disabled.analytics.trackPlayback).not.toHaveBeenCalled()
  })
})
