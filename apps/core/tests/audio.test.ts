import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { audioMetadata, audioPlayback, audioSourceType } from '../shared/utils/audio'
import { acceptedMimeTypes, extensionForMime, mediaKindForMime, possibleMimeTypes } from '../shared/utils/media'
import { AudioProbeError, probeAudio } from '../server/lib/media/audio/probe'
import { audioHandler } from '../server/lib/media/handlers/audio'
import { MediaTypeChange } from '../server/lib/media/handlers/types'
import { videoHandler } from '../server/lib/media/handlers/video'
import { resolveUploadSizes, rulesFor, uploadTypeRules } from '../server/lib/media/limits'
import { analyzeUpload } from '../server/lib/media/service'
import { playbackSources } from '../server/lib/media/sources'
import { detectMimeType } from '../server/lib/media/sniff'
import { receiveUpload, type ReceivedUpload } from '../server/lib/media/upload'
import { bufferSource } from '../server/lib/media/video/source'
import {
  u8,
  u16,
  u32,
  u16le,
  u32le,
  text,
  syncsafe,
  mp3Frame,
  xingFrame,
  frames,
  id3,
  title,
  cover,
  id3v1,
  streamInfo,
  block,
  vorbisComments,
  flac,
  oggPage,
  opusHead,
  opusTags,
  vorbisId,
  vorbisComment,
  vorbisSetup,
  theoraId,
  opusFile,
  chunk,
  pcmFormat,
  wav,
  box,
  fullBox,
  audioEntry,
  esds,
  videoEntry,
  trak,
  aac,
  itunes,
  m4a,
  el,
  webmAudioTrack,
  webmVideoTrack,
  webm,
} from './fixtures/audio'

/**
 * Audio, partie A1-1 (.claude/architecture-audio.md) : reconnaissance des six formats, lecteurs d'en-têtes
 * (MP3, FLAC, Ogg, WAV, M4A, WebM), fichiers hostiles, reclassement des MP4 et WebM, réception, limites et
 * sources de lecture. Petits fichiers fabriqués ici (quelques Kio), sans ffmpeg.
 */

vi.mock('../server/lib/storage', () => ({ useMediaStorage: async () => ({}) }))

afterEach(() => {
  vi.unstubAllGlobals()
})

const probe = (file: Buffer, mimeType: string) => probeAudio(bufferSource(file), mimeType)

// ─── Reconnaissance ──────────────────────────────────────────────────────────

describe('detectMimeType (audio)', () => {
  it('reconnaît les six formats', () => {
    expect(detectMimeType(Buffer.concat([id3([title]), frames(2)]))).toBe('audio/mpeg')
    expect(detectMimeType(frames(3))).toBe('audio/mpeg')
    expect(detectMimeType(flac())).toBe('audio/flac')
    expect(detectMimeType(Buffer.concat([id3([title]), flac()]))).toBe('audio/flac')
    expect(detectMimeType(wav([chunk('fmt ', pcmFormat()), chunk('data', Buffer.alloc(64))]))).toBe('audio/wav')
    expect(detectMimeType(opusFile())).toBe('audio/ogg')
    expect(detectMimeType(oggPage([vorbisId()], { bos: true }))).toBe('audio/ogg')
    expect(detectMimeType(m4a())).toBe('audio/mp4')
    expect(detectMimeType(m4a({ brand: ['M4B ', 'M4A ', 'mp42'] }))).toBe('audio/mp4')
    // MP4 et WebM ambigus : type vidéo d'abord, le gestionnaire tranche.
    expect(detectMimeType(m4a({ brand: ['mp42', 'isom'] }))).toBe('video/mp4')
    expect(detectMimeType(webm())).toBe('video/webm')
  })

  it('un flux Theora parmi les pages de début fait une vidéo, un flux Speex seul n\'est pas reconnu', () => {
    expect(detectMimeType(Buffer.concat([oggPage([vorbisId()], { bos: true }), oggPage([theoraId()], { bos: true, serial: 2 })]))).toBe('video/ogg')
    expect(detectMimeType(oggPage([Buffer.concat([text('Speex   '), Buffer.alloc(72)])], { bos: true }))).toBeUndefined()
  })

  it('refuse M4P, Flash audio, AAC brut, MPEG couches I et II, et les faux positifs', () => {
    expect(detectMimeType(m4a({ brand: ['M4P ', 'M4P ', 'mp42'] }))).toBeUndefined()
    expect(detectMimeType(m4a({ brand: ['F4A ', 'F4A '] }))).toBeUndefined()
    const adts = Buffer.concat([u8(0xFF, 0xF1, 0x50, 0x80, 0x02, 0x1F, 0xFC), Buffer.alloc(200)])
    expect(detectMimeType(adts)).toBeUndefined()
    expect(detectMimeType(Buffer.concat([id3([title]), adts]))).toBeUndefined()
    expect(detectMimeType(frames(3, { layer: 2 }))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([id3([title]), frames(3, { layer: 2 })]))).toBeUndefined()
    // Trame valide suivie d'octets quelconques ; texte ; JPEG ; ID3 invalide (taille non « syncsafe »).
    expect(detectMimeType(Buffer.concat([mp3Frame(), Buffer.alloc(600, 0x41)]))).toBeUndefined()
    expect(detectMimeType(text('Hello, world! '.repeat(80)))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([u8(0xFF, 0xD8, 0xFF, 0xE0), Buffer.alloc(100)]))).toBe('image/jpeg')
    expect(detectMimeType(Buffer.concat([text('ID3'), u8(3, 0, 0, 0x80, 0, 0, 0), Buffer.alloc(50)]))).toBeUndefined()
    // Une seule trame qui ne tient pas dans les octets examinés : reconnue (le gestionnaire en exige quatre).
    expect(detectMimeType(mp3Frame().subarray(0, 300))).toBe('audio/mpeg')
  })

  it('types possibles après l\'analyse', () => {
    expect(possibleMimeTypes('video/mp4')).toEqual(['video/mp4', 'audio/mp4'])
    expect(possibleMimeTypes('audio/mp4')).toEqual(['audio/mp4', 'video/mp4'])
    expect(possibleMimeTypes('video/webm')).toEqual(['video/webm', 'audio/webm'])
    expect(possibleMimeTypes('audio/ogg')).toEqual(['audio/ogg', 'video/ogg'])
    expect(possibleMimeTypes('audio/mpeg')).toEqual(['audio/mpeg', 'audio/flac'])
    expect(possibleMimeTypes('image/png')).toEqual(['image/png'])
    expect(possibleMimeTypes('toString')).toEqual(['toString'])
  })

  it('genre, extension, types acceptés', () => {
    expect(mediaKindForMime('audio/ogg')).toBe('AUDIO')
    expect(extensionForMime('audio/mp4')).toBe('m4a')
    expect(extensionForMime('audio/ogg')).toBe('ogg')
    expect(acceptedMimeTypes(false)).toEqual(expect.arrayContaining(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/flac']))
  })
})

// ─── Lecteurs ────────────────────────────────────────────────────────────────

describe('probeAudio : MP3', () => {
  it('débit constant sans en-tête Xing : durée estimée d\'après la taille', async () => {
    const result = await probe(frames(10), 'audio/mpeg')
    expect(result.duration).toBe(0.261)
    expect(result.metadata).toMatchObject({ container: 'mp3', audioCodec: 'mp3', sampleRate: 44_100, channels: 2, bitsPerSample: null, bitrate: 128_000, durationEstimated: true, playback: 'broad', hasTags: false, hasPicture: false, prepared: null })
  })

  it('en-tête Xing ou Info : durée exacte', async () => {
    const xing = await probe(Buffer.concat([xingFrame(100), frames(9)]), 'audio/mpeg')
    expect(xing.duration).toBe(2.612)
    expect(xing.metadata.durationEstimated).toBe(false)
    const info = await probe(Buffer.concat([xingFrame(100, 'Info'), frames(9)]), 'audio/mpeg')
    expect(info.duration).toBe(2.612)
  })

  it('balises ID3v2 (pochette), ID3v1, APEv2, bourrage et données parasites avant la première trame', async () => {
    // APEv2 (version 2000) : 32 octets d'éléments puis son pied de page, taille 64.
    const ape = Buffer.concat([Buffer.alloc(32), text('APETAGEX'), u32le(2000), u32le(64), u32le(0), u32le(0), Buffer.alloc(8)])
    const file = Buffer.concat([id3([title, cover()], 300), Buffer.alloc(100, 0x11), frames(6, { mono: true }), Buffer.alloc(40), ape, id3v1()])
    const result = await probe(file, 'audio/mpeg')
    expect(result.metadata).toMatchObject({ channels: 1, hasTags: true, hasPicture: true })
    // Son : 6 trames et les 40 octets qui les suivent (APEv2 et ID3v1 exclus).
    expect(result.duration).toBe(Math.round((6 * 417 + 40) * 8 / 128_000 * 1000) / 1000)
  })

  it('suite plus courte que quatre trames qui finit exactement à la fin du son', async () => {
    expect((await probe(frames(2), 'audio/mpeg')).duration).toBe(0.052)
  })

  it('FLAC derrière une balise ID3 : réaffecté à audio/flac ; AAC brut et couche II refusés ; rien de lisible', async () => {
    await expect(probe(Buffer.concat([id3([cover(4000)]), flac()]), 'audio/mpeg')).rejects.toMatchObject({ reason: 'retype', mimeType: 'audio/flac' })
    const adts = Buffer.concat([u8(0xFF, 0xF1, 0x50, 0x80, 0x02, 0x1F, 0xFC), Buffer.alloc(200)])
    await expect(probe(Buffer.concat([id3([title]), adts]), 'audio/mpeg')).rejects.toMatchObject({ reason: 'unsupported' })
    await expect(probe(Buffer.concat([id3([title]), frames(5, { layer: 2 })]), 'audio/mpeg')).rejects.toMatchObject({ reason: 'unsupported' })
    await expect(probe(Buffer.concat([id3([title]), Buffer.alloc(5000, 0x22)]), 'audio/mpeg')).rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('fichiers hostiles : balise ID3 annoncée bien au-delà du fichier, trames incohérentes', async () => {
    const huge = Buffer.concat([text('ID3'), u8(4, 0, 0), syncsafe(256 * 1024 * 1024 - 1), Buffer.alloc(100)])
    await expect(probe(huge, 'audio/mpeg')).rejects.toBeInstanceOf(AudioProbeError)
    const broken = Buffer.concat([mp3Frame(), mp3Frame().subarray(0, 100), mp3Frame()])
    await expect(probe(broken, 'audio/mpeg')).rejects.toMatchObject({ reason: 'unreadable' })
  })
})

describe('probeAudio : FLAC', () => {
  it('STREAMINFO, commentaires et pochette', async () => {
    const comments = block(4, vorbisComments(['TITLE=Song', 'ARTIST=Band']))
    const picture = block(6, Buffer.alloc(100, 9))
    const result = await probe(flac({ blocks: [comments, picture] }), 'audio/flac')
    expect(result.duration).toBe(2)
    expect(result.metadata).toMatchObject({ container: 'flac', audioCodec: 'flac', codecs: 'flac', sampleRate: 44_100, channels: 2, bitsPerSample: 16, playback: 'broad', hasTags: true, hasPicture: true })
    expect((await probe(flac(), 'audio/flac')).metadata).toMatchObject({ hasTags: false, hasPicture: false })
  })

  it('balise ID3 en tête tolérée ; nombre d\'échantillons inconnu ; 24 bits à 96 kHz', async () => {
    expect((await probe(Buffer.concat([id3([title]), flac()]), 'audio/flac')).metadata.hasTags).toBe(true)
    expect((await probe(flac({ info: streamInfo({ samples: 0 }) }), 'audio/flac')).duration).toBeNull()
    const hires = await probe(flac({ info: streamInfo({ sampleRate: 96_000, bits: 24, channels: 6, samples: 96_000 * 5 }) }), 'audio/flac')
    expect(hires).toMatchObject({ duration: 5, metadata: { sampleRate: 96_000, bitsPerSample: 24, channels: 6 } })
  })

  it('refuse un STREAMINFO absent ou invalide, un bloc hors du fichier, l\'absence de trame', async () => {
    await expect(probe(Buffer.concat([text('fLaC'), block(4, vorbisComments([]), true), u8(0xFF, 0xF8)]), 'audio/flac')).rejects.toMatchObject({ reason: 'unreadable' })
    await expect(probe(flac({ info: streamInfo({ sampleRate: 0 }) }), 'audio/flac')).rejects.toMatchObject({ reason: 'unreadable' })
    await expect(probe(Buffer.concat([text('fLaC'), u8(0x80, 0xFF, 0xFF, 0xFF), streamInfo()]), 'audio/flac')).rejects.toMatchObject({ reason: 'unreadable' })
    await expect(probe(flac({ audio: Buffer.alloc(8) }), 'audio/flac')).rejects.toMatchObject({ reason: 'unreadable' })
    // Nombre de commentaires démesuré dans un bloc complet.
    const lying = block(4, Buffer.concat([u32le(0), u32le(4_000_000_000)]))
    await expect(probe(flac({ blocks: [lying] }), 'audio/flac')).rejects.toMatchObject({ reason: 'unreadable' })
  })
})

describe('probeAudio : Ogg', () => {
  it('Opus : durée sans le pré-saut, 48 kHz, commentaires', async () => {
    const result = await probe(opusFile(), 'audio/ogg')
    expect(result.duration).toBe(3)
    expect(result.metadata).toMatchObject({ container: 'ogg', audioCodec: 'opus', codecs: 'opus', sampleRate: 48_000, channels: 2, playback: 'variable', hasTags: true, hasPicture: false })
    const picture = await probe(opusFile({ tags: opusTags([`METADATA_BLOCK_PICTURE=${'A'.repeat(600)}`]) }), 'audio/ogg')
    expect(picture.metadata).toMatchObject({ hasTags: true, hasPicture: true })
    expect((await probe(opusFile({ tags: opusTags([]) }), 'audio/ogg')).metadata.hasTags).toBe(false)
  })

  it('paquet de commentaires réparti sur plusieurs pages', async () => {
    const tags = opusTags([`COMMENT=${'x'.repeat(700)}`])
    const file = Buffer.concat([
      oggPage([opusHead()], { serial: 3, bos: true }),
      oggPage([tags.subarray(0, 510)], { serial: 3, sequence: 1, open: true }),
      oggPage([tags.subarray(510)], { serial: 3, sequence: 2, continued: true }),
      oggPage([Buffer.alloc(100)], { serial: 3, sequence: 3, granule: 48_312n, eos: true }),
    ])
    const result = await probe(file, 'audio/ogg')
    expect(result).toMatchObject({ duration: 1, metadata: { hasTags: true } })
  })

  it('Vorbis et FLAC dans Ogg', async () => {
    const vorbis = Buffer.concat([
      oggPage([vorbisId()], { bos: true }),
      oggPage([vorbisComment(['ARTIST=A']), vorbisSetup()], { sequence: 1 }),
      oggPage([Buffer.alloc(300)], { sequence: 2, granule: 44_100n, eos: true }),
    ])
    expect(await probe(vorbis, 'audio/ogg')).toMatchObject({ duration: 2, metadata: { audioCodec: 'vorbis', sampleRate: 22_050, channels: 1, hasTags: true } })
    const flacId = Buffer.concat([u8(0x7F), text('FLAC'), u8(1, 0), u16(1), text('fLaC'), u8(0, 0, 0, 34), streamInfo({ sampleRate: 48_000 })])
    const oggFlac = Buffer.concat([
      oggPage([flacId], { bos: true }),
      oggPage([Buffer.concat([u8(0x84, 0, 0, 30), vorbisComments([], 'x')])], { sequence: 1 }),
      oggPage([Buffer.alloc(300)], { sequence: 2, granule: 96_000n, eos: true }),
    ])
    expect(await probe(oggFlac, 'audio/ogg')).toMatchObject({ duration: 2, metadata: { audioCodec: 'flac', codecs: 'flac', sampleRate: 48_000, bitsPerSample: 16, hasTags: false } })
  })

  it('Ogg chaîné : durée inconnue ; flux Theora : réaffecté à video/ogg ; Speex seul : refusé', async () => {
    const next = oggPage([opusHead()], { serial: 99, bos: true })
    expect((await probe(opusFile({ extraPages: [next] }), 'audio/ogg')).duration).toBeNull()
    const theora = Buffer.concat([oggPage([opusHead()], { bos: true }), oggPage([theoraId()], { serial: 2, bos: true }), oggPage([opusTags()], { sequence: 1 })])
    await expect(probe(theora, 'audio/ogg')).rejects.toMatchObject({ reason: 'retype', mimeType: 'video/ogg' })
    const speex = oggPage([Buffer.concat([text('Speex   '), Buffer.alloc(72)])], { bos: true })
    await expect(probe(speex, 'audio/ogg')).rejects.toMatchObject({ reason: 'unsupported' })
  })

  it('refuse une page invalide, des paramètres nuls, un en-tête de commentaires absent', async () => {
    await expect(probe(Buffer.concat([text('OggS'), Buffer.alloc(40)]), 'audio/ogg')).rejects.toMatchObject({ reason: 'unreadable' })
    const silent = Buffer.concat([oggPage([opusHead(0)], { bos: true }), oggPage([opusTags()], { sequence: 1 })])
    await expect(probe(silent, 'audio/ogg')).rejects.toMatchObject({ reason: 'unreadable' })
    const noTags = Buffer.concat([oggPage([opusHead()], { bos: true }), oggPage([Buffer.alloc(30, 1)], { sequence: 1 })])
    await expect(probe(noTags, 'audio/ogg')).rejects.toMatchObject({ reason: 'unreadable' })
  })
})

describe('probeAudio : WAV', () => {
  it('PCM entier : durée, profondeur, débit ; balises LIST', async () => {
    const file = wav([chunk('fmt ', pcmFormat()), chunk('LIST', Buffer.concat([text('INFO'), chunk('IART', text('Me\0'))])), chunk('data', Buffer.alloc(17_640))])
    const result = await probe(file, 'audio/wav')
    expect(result.duration).toBe(0.1)
    expect(result.metadata).toMatchObject({ container: 'wav', audioCodec: 'lpcm', codecs: null, sampleRate: 44_100, channels: 2, bitsPerSample: 16, bitrate: 1_411_200, playback: 'broad', hasTags: true })
  })

  it('flottant et compressé : compatibilité variable ; WAV écrit en flux ; format étendu', async () => {
    expect((await probe(wav([chunk('fmt ', pcmFormat({ tag: 3, bits: 32 })), chunk('data', Buffer.alloc(3528))]), 'audio/wav')).metadata).toMatchObject({ audioCodec: 'float', playback: 'variable' })
    const adpcm = wav([chunk('fmt ', Buffer.concat([u16le(0x11), u16le(1), u32le(8000), u32le(4055), u16le(256), u16le(4)])), chunk('fact', u32le(16_000)), chunk('data', Buffer.alloc(8110))])
    expect(await probe(adpcm, 'audio/wav')).toMatchObject({ duration: 2, metadata: { audioCodec: 'adpcm', bitsPerSample: null } })
    const streamed = Buffer.concat([text('RIFF'), u32le(0xFFFFFFFF), text('WAVE'), chunk('fmt ', pcmFormat({ channels: 1 })), text('data'), u32le(0xFFFFFFFF), Buffer.alloc(8820)])
    expect((await probe(streamed, 'audio/wav')).duration).toBe(0.1)
    const extensible = Buffer.concat([u16le(0xFFFE), u16le(2), u32le(48_000), u32le(288_000), u16le(6), u16le(24), u16le(22), u16le(24), u32le(3), u16le(1), Buffer.alloc(14)])
    expect((await probe(wav([chunk('fmt ', extensible), chunk('data', Buffer.alloc(28_800))]), 'audio/wav')).metadata).toMatchObject({ audioCodec: 'lpcm', bitsPerSample: 24, playback: 'broad' })
  })

  it('refuse l\'absence de fmt ou de data, un format incohérent', async () => {
    await expect(probe(wav([chunk('data', Buffer.alloc(100))]), 'audio/wav')).rejects.toMatchObject({ reason: 'unreadable' })
    await expect(probe(wav([chunk('fmt ', pcmFormat())]), 'audio/wav')).rejects.toMatchObject({ reason: 'unreadable' })
    await expect(probe(wav([chunk('fmt ', pcmFormat({ channels: 0 })), chunk('data', Buffer.alloc(10))]), 'audio/wav')).rejects.toMatchObject({ reason: 'unreadable' })
  })
})

describe('probeAudio : M4A et WebM', () => {
  it('AAC dans M4A : codecs, fréquence et canaux, balises iTunes et pochette', async () => {
    const result = await probe(m4a({ extra: [itunes(box('\xA9nam', box('data', u32(1), u32(0), text('Song'))), box('covr', box('data', u32(13), u32(0), Buffer.alloc(50))))] }), 'audio/mp4')
    expect(result.duration).toBe(3)
    expect(result.metadata).toMatchObject({ container: 'm4a', audioCodec: 'mp4a', codecs: 'mp4a.40.2', sampleRate: 48_000, channels: 2, bitsPerSample: null, playback: 'broad', hasTags: true, hasPicture: true })
    expect((await probe(m4a(), 'audio/mp4')).metadata).toMatchObject({ hasTags: false, hasPicture: false })
  })

  it('ALAC : profondeur et fréquence de sa configuration ; son chiffré refusé ; piste vidéo : réaffecté', async () => {
    const alacConfig = fullBox('alac', 0, 0, u32(4096), u8(0, 24, 40, 10, 14, 2), u16(255), u32(0), u32(0), u32(96_000))
    const alac = await probe(m4a({ tracks: [trak('soun', audioEntry('alac', alacConfig), 96_000 * 3)] }), 'audio/mp4')
    expect(alac.metadata).toMatchObject({ audioCodec: 'alac', codecs: 'alac', sampleRate: 96_000, bitsPerSample: 24, channels: 2, playback: 'variable' })
    await expect(probe(m4a({ tracks: [trak('soun', audioEntry('enca', esds()))] }), 'audio/mp4')).rejects.toMatchObject({ reason: 'unsupported' })
    await expect(probe(m4a({ tracks: [trak('vide', videoEntry()), aac()] }), 'audio/mp4')).rejects.toMatchObject({ reason: 'retype', mimeType: 'video/mp4' })
    await expect(probe(m4a({ tracks: [] }), 'audio/mp4')).rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('WebM audio : Opus, fréquence et canaux ; pièces jointes ; piste vidéo : réaffecté', async () => {
    const result = await probe(webm(), 'audio/webm')
    expect(result).toMatchObject({ duration: 4.2, metadata: { container: 'webm', audioCodec: 'opus', codecs: 'opus', sampleRate: 48_000, channels: 2, playback: 'variable', hasTags: false, hasPicture: false } })
    const tagged = await probe(webm([webmAudioTrack()], [el(0x1254C367, el(0x7373)), el(0x1941A469, el(0x61A7))]), 'audio/webm')
    expect(tagged.metadata).toMatchObject({ hasTags: true, hasPicture: true })
    await expect(probe(webm([webmVideoTrack(), webmAudioTrack()]), 'audio/webm')).rejects.toMatchObject({ reason: 'retype', mimeType: 'video/webm' })
  })
})

// ─── Gestionnaires et reclassement ───────────────────────────────────────────

async function withFile<T>(data: Buffer, task: (path: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'surge-media-audio-test-'))
  try {
    const path = join(directory, 'upload')
    await writeFile(path, data)
    return await task(path)
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function stubErrors() {
  vi.stubGlobal('createError', (input: { statusCode: number, statusMessage: string, data: unknown }) => Object.assign(new Error(input.statusMessage), input))
}

const upload = (path: string, size: number): ReceivedUpload => ({ path, size, checksum: '0'.repeat(64), filename: 'upload', fields: {}, cleanup: async () => {} })

describe('gestionnaires et reclassement (MP4 et WebM vidéo ou son)', () => {
  it('le gestionnaire vidéo réaffecte un MP4 ou un WebM sans vidéo ; un MOV sans vidéo reste refusé', async () => {
    stubErrors()
    await withFile(m4a({ brand: ['mp42', 'isom'] }), async (path) => {
      await expect(videoHandler.inspect(path, 'video/mp4')).rejects.toBeInstanceOf(MediaTypeChange)
      await expect(videoHandler.inspect(path, 'video/mp4')).rejects.toMatchObject({ mimeType: 'audio/mp4' })
      await expect(videoHandler.inspect(path, 'video/quicktime')).rejects.toMatchObject({ statusCode: 415 })
    })
    await withFile(webm(), async (path) => {
      await expect(videoHandler.inspect(path, 'video/webm')).rejects.toMatchObject({ mimeType: 'audio/webm' })
    })
  })

  it('gestionnaire audio : métadonnées, 415 et 422', async () => {
    stubErrors()
    await withFile(frames(10), async (path) => {
      expect(await audioHandler.inspect(path, 'audio/mpeg')).toMatchObject({ width: null, height: null, duration: 0.261, metadata: { container: 'mp3' } })
    })
    await withFile(frames(5, { layer: 2 }), async (path) => {
      await expect(audioHandler.inspect(path, 'audio/mpeg')).rejects.toMatchObject({ statusCode: 415, data: { code: 'UNSUPPORTED_TYPE' } })
    })
    await withFile(Buffer.concat([text('fLaC'), Buffer.alloc(10)]), async (path) => {
      await expect(audioHandler.inspect(path, 'audio/flac')).rejects.toMatchObject({ statusCode: 422, data: { code: 'UNREADABLE_FILE' } })
    })
  })

  it('analyse : MP4 sans vidéo → son, M4A avec vidéo → vidéo, FLAC derrière ID3 → FLAC', async () => {
    stubErrors()
    const accepted = acceptedMimeTypes(false)
    const audioMp4 = m4a({ brand: ['mp42', 'isom'] })
    await withFile(audioMp4, async (path) => {
      expect(await analyzeUpload(upload(path, audioMp4.length), { acceptedTypes: accepted })).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/mp4', extension: 'm4a', inspected: { metadata: { container: 'm4a' } } })
    })
    const videoM4a = m4a({ tracks: [trak('vide', videoEntry()), aac()] })
    await withFile(videoM4a, async (path) => {
      // Piste vidéo sans dimensions dans tkhd : dimensions codées (640 × 360).
      expect(await analyzeUpload(upload(path, videoM4a.length), { acceptedTypes: accepted })).toMatchObject({ kind: 'VIDEO', mimeType: 'video/mp4', extension: 'mp4' })
    })
    const hidden = Buffer.concat([id3([cover(4000)]), flac()])
    await withFile(hidden, async (path) => {
      expect(await analyzeUpload(upload(path, hidden.length), { acceptedTypes: accepted })).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/flac', extension: 'flac' })
    })
    const webmAudio = webm()
    await withFile(webmAudio, async (path) => {
      expect(await analyzeUpload(upload(path, webmAudio.length), { acceptedTypes: accepted })).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/webm', extension: 'webm' })
    })
  })

  it('analyse : restriction jamais élargie, limite du genre définitif, Ogg Theora sans traitement actif', async () => {
    stubErrors()
    const audioMp4 = m4a({ brand: ['mp42', 'isom'] })
    await withFile(audioMp4, async (path) => {
      // Jeton qui ne cite que video/mp4 : un son MP4 est refusé.
      await expect(analyzeUpload(upload(path, audioMp4.length), { acceptedTypes: ['video/mp4'] })).rejects.toMatchObject({ statusCode: 415, data: { code: 'UNSUPPORTED_TYPE', accepted: ['video/mp4'] } })
      // Limite audio plus basse que celle des vidéos : 413 après la réception.
      const maxSizeFor = (type: string) => type.startsWith('audio/') ? 100 : 10_000
      await expect(analyzeUpload(upload(path, audioMp4.length), { acceptedTypes: acceptedMimeTypes(false), maxSizeFor })).rejects.toMatchObject({ statusCode: 413, data: { code: 'FILE_TOO_LARGE', maxSize: 100 } })
    })
    // 22 flux Opus (47 octets par page de début) : la page de début Theora tombe après les 1024 octets reconnus.
    const opusStreams = Array.from({ length: 22 }, (_, index) => oggPage([opusHead()], { serial: index + 1, bos: true }))
    const theora = Buffer.concat([...opusStreams, oggPage([theoraId()], { serial: 100, bos: true }), oggPage([opusTags()], { serial: 1, sequence: 1 })])
    await withFile(theora, async (path) => {
      expect(detectMimeType(theora.subarray(0, 1024))).toBe('audio/ogg')
      expect(acceptedMimeTypes(false)).not.toContain('video/ogg')
      // Réaffecté à video/ogg, type converti refusé sans traitement actif : 415 sans lancer l'analyse vidéo.
      await expect(analyzeUpload(upload(path, theora.length), { acceptedTypes: acceptedMimeTypes(false) })).rejects.toMatchObject({ statusCode: 415, data: { code: 'UNSUPPORTED_TYPE' } })
    })
  })
})

// ─── Réception et limites ────────────────────────────────────────────────────

function multipartEvent(file: Buffer): Parameters<typeof receiveUpload>[0] {
  const boundary = 'surgemediaboundary'
  const body = Buffer.concat([
    text(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    file,
    text(`\r\n--${boundary}--\r\n`),
  ])
  const req = Object.assign(new PassThrough(), { headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(body.length) } })
  req.end(body)
  return { node: { req, res: {} } } as unknown as Parameters<typeof receiveUpload>[0]
}

describe('réception d\'un MP4 vidéo ou son', () => {
  const file = Buffer.concat([m4a({ brand: ['mp42', 'isom'] }), Buffer.alloc(2000)])

  it('admis si l\'un de ses types possibles l\'est, avec la plus grande de leurs limites', async () => {
    stubErrors()
    const received = await receiveUpload(multipartEvent(file), rulesFor({ VIDEO: 100, AUDIO: 10_000 }, ['audio/mp4']))
    expect(received.size).toBe(file.length)
    await received.cleanup()
    const both = await receiveUpload(multipartEvent(file), rulesFor({ VIDEO: 10_000, AUDIO: 100 }))
    await both.cleanup()
    await expect(receiveUpload(multipartEvent(file), rulesFor({ VIDEO: 10_000, AUDIO: 10_000 }, ['audio/mpeg']))).rejects.toMatchObject({ statusCode: 415 })
  })

  it('remplacement : genre attendu parmi les genres possibles, limite de ce genre', async () => {
    stubErrors()
    const sizes = { IMAGE: 10_000, VIDEO: 10_000, AUDIO: 100 }
    await expect(receiveUpload(multipartEvent(file), { ...rulesFor(sizes), expectedKind: 'AUDIO' })).rejects.toMatchObject({ statusCode: 413, data: { maxSize: 100 } })
    await expect(receiveUpload(multipartEvent(file), { ...rulesFor(sizes), expectedKind: 'IMAGE' })).rejects.toMatchObject({ statusCode: 422, data: { code: 'KIND_MISMATCH' } })
    const video = await receiveUpload(multipartEvent(file), { ...rulesFor(sizes), expectedKind: 'VIDEO' })
    await video.cleanup()
  })

  it('limite par défaut et types publiés par GET /me', () => {
    expect(resolveUploadSizes({})).toMatchObject({ AUDIO: 512 * 1024 * 1024 })
    expect(resolveUploadSizes({ AUDIO: '1000' })).toMatchObject({ AUDIO: 1000 })
    const rules = uploadTypeRules(rulesFor({ IMAGE: 1, VIDEO: 2, AUDIO: 3 }, ['image/png', 'audio/ogg']))
    expect(rules).toEqual([
      { mimeType: 'image/png', extension: 'png', kind: 'image', maxSize: 1, converted: false },
      { mimeType: 'audio/ogg', extension: 'ogg', kind: 'audio', maxSize: 3, converted: false },
    ])
  })
})

// ─── Métadonnées partagées et sources ────────────────────────────────────────

describe('métadonnées audio (partagées) et sources de lecture', () => {
  it('compatibilité de lecture', () => {
    expect(audioPlayback('mp3', 'mp3', 'mp3')).toBe('broad')
    expect(audioPlayback('m4a', 'mp4a', 'mp4a.40.2')).toBe('broad')
    expect(audioPlayback('m4a', 'mp4a', 'mp4a.40.42')).toBe('variable')
    expect(audioPlayback('m4a', 'alac', 'alac')).toBe('variable')
    expect(audioPlayback('flac', 'flac', 'flac')).toBe('broad')
    expect(audioPlayback('wav', 'lpcm', null)).toBe('broad')
    expect(audioPlayback('wav', 'float', null)).toBe('variable')
    expect(audioPlayback('ogg', 'opus', 'opus')).toBe('variable')
    expect(audioPlayback('webm', 'opus', 'opus')).toBe('variable')
  })

  it('lecture de la colonne JSON et type des sources', () => {
    expect(audioMetadata({ container: 'ogg', audioCodec: 'opus', sampleRate: 48_000, channels: -1, playback: 'oops', prepared: ['metadata', 'x'] })).toMatchObject({ codecs: null, sampleRate: 48_000, channels: null, playback: 'variable', prepared: ['metadata'], hasTags: false })
    expect(audioMetadata({ container: 'mp4', audioCodec: 'mp4a' })).toBeNull()
    expect(audioMetadata(null)).toBeNull()
    expect(audioSourceType('audio/ogg', 'opus')).toBe('audio/ogg; codecs="opus"')
    expect(audioSourceType('audio/mp4', 'mp4a.40.2')).toBe('audio/mp4; codecs="mp4a.40.2"')
    expect(audioSourceType('audio/mpeg', 'mp3')).toBe('audio/mpeg')
    expect(audioSourceType('audio/flac', 'flac')).toBe('audio/flac')
    expect(audioSourceType('audio/webm', null)).toBe('audio/webm')
  })

  it('sources : l\'original d\'un son, rien sans métadonnées audio', () => {
    const metadata = { container: 'ogg', audioCodec: 'opus', codecs: 'opus', bitrate: 96_000 }
    const media = { kind: 'AUDIO' as const, mimeType: 'audio/ogg', metadata, width: null, height: null, size: 1234 }
    expect(playbackSources(media, [], () => '/m/a/v1/episode.ogg')).toEqual([
      { url: '/m/a/v1/episode.ogg', type: 'audio/ogg; codecs="opus"', width: null, height: null, bitrate: 96_000, size: 1234, rendition: null },
    ])
    expect(playbackSources({ ...media, metadata: null }, [], () => 'x')).toEqual([])
  })
})
