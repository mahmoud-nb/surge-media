// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { type Component, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createSurgeMedia, SmAudio, SmGallery, SmImage, SmLightbox, SmMedia, SmMediaBrowser, SmMediaField, SmMediaPicker, SmPicture, SmProcessingStatus, SmThumbnail, SmUploader, SmVideo } from '../src'
import { audioMedia, imageMedia, privateImage, project, videoMedia } from '../../client/tests/fixtures'

/**
 * Rendu serveur dans Node (aucun `window`) : les paquets s'importent sans navigateur et produisent un
 * balisage complet et déterministe (srcset, dimensions, texte alternatif, sources vidéo).
 */
async function render(component: Component, props: Record<string, unknown>, options: Parameters<typeof createSurgeMedia>[0] = {}) {
  const app = createSSRApp({ render: () => h(component, props) })
  app.use(createSurgeMedia(options))
  return renderToString(app)
}

describe('rendu serveur', () => {
  it('aperçu pendant le chargement : couleur par défaut, ThumbHash ou rien, propriété puis réglage global', async () => {
    expect(await render(SmImage, { media: imageMedia, placeholder: 'none' })).not.toContain('background')
    const blurred = await render(SmPicture, { media: imageMedia }, { defaults: { placeholder: 'thumbhash' } })
    expect(blurred).toContain('background-image:url(&quot;data:image/png;base64,')
    expect(blurred).toContain('background-position:30% 60%')
    expect(await render(SmImage, { media: imageMedia, placeholder: 'color' }, { defaults: { placeholder: 'none' } })).toContain('background-color:#845731')
    // Image transparente (pas de couleur) ou média sans aperçu calculé : aucun fond.
    expect(await render(SmImage, { media: { ...imageMedia, placeholder: { thumbhash: imageMedia.placeholder!.thumbhash, color: null } } })).not.toContain('background')
    expect(await render(SmImage, { media: { ...imageMedia, placeholder: null } })).not.toContain('background')
    // Vignette, pochette et affiche : même fond.
    const withPlaceholder = { placeholder: imageMedia.placeholder }
    expect(await render(SmThumbnail, { media: { ...videoMedia, ...withPlaceholder } })).toContain('background-color:#845731')
    expect(await render(SmAudio, { media: { ...audioMedia, ...withPlaceholder } })).toContain('background-color:#845731')
    expect(await render(SmVideo, { media: { ...videoMedia, ...withPlaceholder } })).toContain('background-color:#845731')
    // Affiche fournie en URL : l'aperçu du média ne lui correspond pas.
    expect(await render(SmVideo, { media: { ...videoMedia, ...withPlaceholder }, poster: 'https://example.com/affiche.jpg' })).not.toContain('background-color')
  })

  it('SmImage : srcset, sizes, dimensions et texte alternatif, sans plugin configuré', async () => {
    const html = await render(SmImage, { media: imageMedia, widths: [640, 1280], sizes: '(min-width: 800px) 50vw, 100vw' })
    expect(html).toContain('srcset="https://media.example.com/m/cmimage0001/v3/w_640/plage-au-crepuscule.webp 640w, https://media.example.com/m/cmimage0001/v3/w_1280/plage-au-crepuscule.webp 1280w"')
    expect(html).toContain('sizes="(min-width: 800px) 50vw, 100vw"')
    expect(html).toContain('width="1280" height="853"')
    expect(html).toContain('alt="Une plage au coucher du soleil"')
    expect(html).toContain('loading="lazy"')
    // Aperçu `color` par défaut (core 0.3.0) : couleur moyenne en fond tant que l'image n'est pas chargée.
    expect(html).toContain('style="max-width:100%;height:auto;background-color:#845731;"')
    // Rendu identique à chaque fois (hydratation sans écart).
    expect(await render(SmImage, { media: imageMedia, widths: [640, 1280] })).toBe(await render(SmImage, { media: imageMedia, widths: [640, 1280] }))
  })

  it('SmImage : politique et formats du projet connus dès le rendu serveur', async () => {
    const presetsOnly = await render(SmImage, { media: imageMedia, priority: true }, { project: { ...project, transformPolicy: 'presets', transformFormats: ['jpg'] } })
    expect(presetsOnly).toContain('/preview/plage-au-crepuscule.jpg 480w')
    expect(presetsOnly).not.toContain('/w_')
    expect(presetsOnly).toContain('loading="eager" fetchpriority="high"')
    // Média privé en politique « signed » : le gabarit signé permet les paramètres libres.
    const signed = await render(SmImage, { media: privateImage, width: 320, decorative: true }, { project: { ...project, transformPolicy: 'signed' } })
    expect(signed).toContain('/w_320/plage-au-crepuscule.webp?exp=1900000000&amp;kid=abcd1234&amp;scope=derived&amp;sig=')
    expect(signed).toMatch(/ alt[ >]/) // alt vide (équivalent à alt="")
  })

  it('SmPicture : sources par format activé, repli JPEG, direction artistique', async () => {
    const html = await render(SmPicture, {
      media: imageMedia,
      widths: [800],
      sources: [{ media: '(max-width: 600px)', aspect: 1, widths: [600] }],
    }, { defaults: { formats: ['jpg', 'webp', 'avif'] } })
    expect(html).toMatch(/<source media="\(max-width: 600px\)" type="image\/avif" srcset="[^"]*\/w_600,h_600\/plage-au-crepuscule\.avif 600w"/)
    expect(html).toContain('type="image/webp" srcset="https://media.example.com/m/cmimage0001/v3/w_800/plage-au-crepuscule.webp 800w"')
    expect(html).toContain('src="https://media.example.com/m/cmimage0001/v3/w_800/plage-au-crepuscule.jpg"')
    expect(html.indexOf('image/avif"')).toBeLessThan(html.indexOf('image/webp"'))
  })

  it('SmVideo : sources dans l\'ordre, sous-titres, affiche, aucune lecture automatique', async () => {
    const html = await render(SmVideo, { media: videoMedia })
    // Streaming (phase D4) : liste principale en premier, puis les sources progressives.
    expect(html).toMatch(/<source src="[^"]*hls\/master\.m3u8" type="application\/vnd\.apple\.mpegurl">\s*(?:<!--\[-->)?\s*<source src="[^"]*av1\.webm" type="video\/webm; codecs=&quot;av01\.0\.08M\.08, opus&quot;">\s*<source src="[^"]*h264\.mp4"/)
    expect(await render(SmVideo, { media: videoMedia, streaming: 'off' })).not.toContain('master.m3u8')
    expect(await render(SmVideo, { media: { ...videoMedia, textTracks: [] } })).toContain('crossorigin="anonymous"')
    expect(await render(SmVideo, { media: { ...videoMedia, textTracks: [], streaming: null } })).not.toContain('crossorigin')
    expect(html).toContain('<track kind="captions" srclang="fr" label="Français" src="https://media.example.com/m/cmvideo0001/v2/tracks/cmtrack0001.vtt" default>')
    expect(html).toContain('crossorigin="anonymous"')
    expect(html).toContain('poster="https://media.example.com/m/cmvideo0001/v2/w_1280/visite.webp"')
    expect(html).toContain('aria-label="Visite"')
    expect(html).toContain('preload="metadata"')
    expect(html).not.toContain('autoplay')
    expect(html).toContain('Votre navigateur ne peut pas lire cette vidéo.')
  })

  it('SmVideo : sans source lisible, état du traitement et lien vers l\'original ; en anglais', async () => {
    const pending = { ...videoMedia, sources: [], streaming: null, processing: { status: 'processing' as const, progress: 0.25, error: null, updatedAt: '2026-10-15T10:00:00.000Z' } }
    const html = await render(SmVideo, { media: pending, lazy: true }, { locale: 'en' })
    expect(html).toContain('This video will play here as soon as its compatible version is ready.')
    expect(html).toContain('Processing')
    expect(html).toContain('<progress max="1" value="0.25" aria-label="Processing progress">')
    expect(html).toContain('25%')
    expect(html).toContain(`href="${videoMedia.url}"`)
    expect(html).toContain('Download the original video')
  })

  it('SmAudio : source, pochette, pistes sans default, transcription, aucune lecture automatique ; en anglais', async () => {
    const html = await render(SmAudio, { media: audioMedia })
    expect(html).toContain('<source src="https://media.example.com/m/cmaudio0001/v1/entretien.mp3" type="audio/mpeg">')
    expect(html).toContain('preload="metadata"')
    expect(html).toContain('aria-label="Entretien"')
    expect(html).toContain('crossorigin="anonymous"')
    expect(html).toContain('<track kind="captions" srclang="fr" label="Français" src="https://media.example.com/m/cmaudio0001/v1/tracks/cmtrack0002.vtt" data-track-id="cmtrack0002">')
    expect(html).not.toMatch(/<track[^>]* default/)
    expect(html).not.toMatch(/autoplay|loop/)
    expect(html).toMatch(/<img class="sm-audio__cover" src="[^"]*\/w_96,h_96\/entretien\.webp"[^>]* alt=""/)
    expect(html).toContain('<details class="sm-audio__transcript" open>')
    expect(html).toContain('Transcription')
    expect(html).toContain('Français · Transcription')
    expect(html).toContain('English · Traduction')
    expect(html).not.toContain('Chapitres ·')
    expect(html).toContain('Chargement de la transcription…')
    expect(html).toContain('Votre navigateur ne peut pas lire ce son.')
    const en = await render(SmAudio, { media: audioMedia, cover: false, transcriptOpen: false, label: 'Interview' }, { locale: 'en' })
    expect(en).not.toContain('sm-audio__cover')
    expect(en).toContain('<details class="sm-audio__transcript">')
    expect(en).toContain('aria-label="Interview"')
    expect(en).toContain('Transcript')
    expect(en).toContain('Download (.vtt)')
    const pending = await render(SmAudio, { media: { ...audioMedia, sources: [], processing: { status: 'processing', progress: 0.4, error: null, updatedAt: '2026-12-23T10:00:00.000Z' } } })
    expect(pending).not.toContain('<audio')
    expect(pending).toContain('dès que sa version compatible sera prête')
    expect(pending).toContain('Traitement en cours')
    const noCover = await render(SmAudio, { media: { ...audioMedia, poster: null, urlTemplate: null, textTracks: [], sources: [] } })
    expect(noCover).not.toContain('<img')
    expect(noCover).not.toContain('<details')
    expect(noCover).toContain('<source src="https://media.example.com/m/cmaudio0001/v1/entretien.mp3" type="audio/mpeg">')
  })

  it('SmGallery : rendue entièrement par le serveur, visionneuse fermée et vide', async () => {
    const html = await render(SmGallery, { media: [imageMedia, videoMedia], size: 200 })
    expect(html).toContain('grid-template-columns:repeat(auto-fill, minmax(min(100%, 200px), 1fr))')
    expect(html).toContain('w_320,h_320/plage-au-crepuscule.webp 320w')
    expect(html).toContain('sizes="auto, (max-width: 400px) 100vw, 300px"')
    expect(html).toContain('alt="Une plage au coucher du soleil"')
    expect(html).toMatch(/<dialog class="sm-lightbox"[^>]*><!--.*?--><\/dialog>/)
    expect(html).not.toMatch(/<dialog[^>]*display/)
    expect(await render(SmGallery, { media: [imageMedia] })).toBe(await render(SmGallery, { media: [imageMedia] }))
    // Liste lue par le client : le serveur ne lit rien, le navigateur prend la suite.
    expect(await render(SmGallery, { query: {} }, { baseUrl: 'https://media.example.com', projectId: 'cmproject01', publishableKey: 'sm_pk_x', loadProject: false })).toContain('Chargement des médias…')
    expect(await render(SmLightbox, { media: [imageMedia] })).toContain('<dialog')
  })

  it('SmMedia, SmThumbnail, SmProcessingStatus', async () => {
    expect(await render(SmMedia, { media: imageMedia, width: 200 })).toContain('<img class="sm-image"')
    expect(await render(SmMedia, { media: videoMedia })).toContain('<video')
    expect(await render(SmMedia, { media: audioMedia, transcript: false })).toContain('<audio')
    const cover = await render(SmThumbnail, { media: audioMedia, size: 120 })
    expect(cover).toContain('/w_120,h_120/entretien.webp')
    expect(cover).toContain('sm-icon--audio-lines')
    expect(cover).toContain('3:22')
    const noCover = await render(SmThumbnail, { media: { ...audioMedia, poster: null, urlTemplate: null, altText: null } })
    expect(noCover).toContain('role="img" aria-label="Audio"')
    expect(noCover).toContain('sm-icon--audio-lines')
    // En attente, sans pochette : état dans le coin, ou seul au centre d'une petite vignette (icônes jamais superposées).
    const waiting = { ...audioMedia, poster: null, urlTemplate: null, duration: null, processing: { status: 'pending', progress: null, error: null, updatedAt: '2026-12-23T10:00:00.000Z' } }
    const large = await render(SmThumbnail, { media: waiting, size: 120 })
    expect(large).toContain('sm-thumbnail__status')
    expect(large).toContain('sm-icon--audio-lines')
    const small = await render(SmThumbnail, { media: waiting, size: 40 })
    expect(small).not.toContain('sm-thumbnail__status')
    expect(small).not.toContain('sm-icon--audio-lines')
    expect(small).toContain('sm-icon--hourglass')
    expect(small).toContain('En attente de traitement')
    const thumbnail = await render(SmThumbnail, { media: videoMedia, size: 120 })
    expect(thumbnail).toContain('/w_120,h_120/visite.webp')
    expect(thumbnail).toContain('1:23')
    // Intl sépare nombre et unité par une espace insécable.
    expect(thumbnail).toMatch(/Durée : 1\sminute et 23\ssecondes/)
    const failed = await render(SmProcessingStatus, { processing: { status: 'failed', progress: null, error: 'TOO_LONG', updatedAt: '2026-10-15T10:00:00.000Z' } })
    expect(failed).toContain('Traitement interrompu')
    expect(failed).toContain('Le média dépasse la durée maximale de traitement.')
    expect(failed).toContain('role="status"')
  })

  it('SmUploader : champ natif et bouton libellé ; règles fournies : aide et attribut accept ; sans client : indisponible', async () => {
    const client = { media: {}, uploadRules: async () => null } as never
    const pending = await render(SmUploader, {}, { client, loadProject: false })
    expect(pending).toContain('type="file"')
    expect(pending).toContain('accept="image/*,video/*,audio/*"')
    expect(pending).toMatch(/<input id="([^"]+)"[^>]*type="file"[\s\S]*<label for="\1" class="sm-uploader__button"><!--\[-->Choisir des fichiers<!--\]--><\/label>/)
    expect(pending).not.toContain('aria-describedby')
    const rules = { types: [{ mimeType: 'image/png', extension: 'png', kind: 'image', maxSize: 2048, converted: false }], remaining: null, resumable: { chunkSize: 16 * 1024 * 1024 }, visibility: null, folderId: null }
    const ready = await render(SmUploader, { rules, multiple: false }, { client, loadProject: false, locale: 'en' })
    expect(ready).toContain('accept="image/png,.png"')
    expect(ready).toContain('Choose a file')
    expect(ready.replace(/[\u00A0\u202F]/g, ' ')).toContain('Images: PNG, 2 kB at most.')
    expect(ready).toMatch(/aria-describedby="[^"]+"/)
    expect(await render(SmUploader, {})).toContain('L&#39;envoi de fichiers n&#39;est pas disponible.')
  })

  it('SmMediaPicker et SmMediaField : fenêtre fermée, champs masqués déjà là, aucun média demandé', async () => {
    const options = { baseUrl: 'https://media.example.com', projectId: 'p1', getToken: async () => { throw new Error('no token on the server') } }
    const html = await render(SmMediaField, { label: 'Photos', name: 'photos', multiple: true, modelValue: ['m2', 'm1'], required: true }, options)
    expect(html).toContain('<input type="hidden" name="photos" value="m2">')
    expect(html.indexOf('value="m2"')).toBeLessThan(html.indexOf('value="m1"'))
    expect(html).toContain('(obligatoire)')
    expect(html).toContain('Chargement du média…')
    expect(html).not.toContain('sm-browser__toolbar')
    expect(await render(SmMediaPicker, { inline: true }, options)).toContain('sm-browser__toolbar')
  })

  it('SmMediaBrowser : structure rendue, médias lus ensuite par le navigateur', async () => {
    const options = { baseUrl: 'https://media.example.com', projectId: 'cmproject01', publishableKey: 'sm_pk_test' }
    const html = await render(SmMediaBrowser, { selection: 'multiple', modelValue: ['cmimage0001'] }, options)
    expect(html).toContain('role="search"')
    expect(html).toContain('Chargement des médias…')
    expect(html).toContain('Médias choisis : 1.')
    expect(await render(SmMediaBrowser, {})).toContain('Les médias ne peuvent pas être affichés ici.')
  })
})
