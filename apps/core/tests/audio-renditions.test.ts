import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_CONTAINER_BY_MIME, AUDIO_CONTAINERS, type AudioContainer, type AudioMetadata, audioMetadata, audioRenditionUseful, CONVERTED_AUDIO_CONTAINERS } from '../shared/utils/audio'
import { acceptedMimeTypes, CONVERTED_AUDIO_TYPES, extensionForMime, mediaKindForMime, possibleMimeTypes } from '../shared/utils/media'
import { AUDIO_MAX_DURATION } from '../shared/utils/video-processing'
import { readAsfHeader } from '../server/lib/media/audio/asf'
import { convertedAudioContainerFor, convertedAudioMetadata, soundOnlyType } from '../server/lib/media/audio/converted'
import { probeAudio } from '../server/lib/media/audio/probe'
import { originalDisposition } from '../server/lib/media/delivery'
import { parseDeliveryPath } from '../server/lib/media/delivery-path'
import { audioHandler } from '../server/lib/media/handlers/audio'
import { MediaTypeChange } from '../server/lib/media/handlers/types'
import { videoHandler } from '../server/lib/media/handlers/video'
import { analyzeUpload } from '../server/lib/media/service'
import { detectMimeType } from '../server/lib/media/sniff'
import { playbackSources } from '../server/lib/media/sources'
import type { ReceivedUpload } from '../server/lib/media/upload'
import { renditionPath } from '../server/lib/media/urls'
import { bufferSource } from '../server/lib/media/video/source'
import { AUDIO_DECODERS, AUDIO_INPUT_FORMATS, audioCoverArgs, audioFfprobeArgs, audioRenditionArgs, COVER_MAX_SIZE, MAX_OUTPUT_SIZE } from '../server/lib/video-processing/args'
import { type AudioPlanInput, planAudioJob, probedAudioMetadata, renditionDuration } from '../server/lib/video-processing/audio-plan'
import { type AudioFileProbe, parseAudioFfprobe } from '../server/lib/video-processing/ffprobe'
import { resolveVideoProcessingSettings } from '../server/lib/video-processing/settings'
import { aac, box, el, frames, ftyp, id3, idBytes, m4a, strEl, text, title, trak, u8, u32, u32le, videoEntry, webmAudioTrack, webmVideoTrack } from './fixtures/audio'

/**
 * Audio A2, partie serveur (.claude/architecture-audio-a2.md) : formats convertis (reconnaissance, reclassement des
 * conteneurs partagés avec la vidéo, refus à l'envoi), règle du rendu AAC, plan de la tâche, arguments de ffmpeg,
 * lecture de ffprobe, sources et diffusion. Petits fichiers fabriqués ici, sans ffmpeg (audio-ffmpeg.test.ts).
 */

vi.mock('../server/lib/storage', () => ({ useMediaStorage: async () => ({}) }))

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubErrors() {
  vi.stubGlobal('createError', (input: { statusCode: number, statusMessage: string, data: unknown }) => Object.assign(new Error(input.statusMessage), input))
}

async function withFile<T>(data: Buffer, task: (path: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'surge-media-audio-a2-'))
  try {
    const path = join(directory, 'upload.bin')
    await writeFile(path, data)
    return await task(path)
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const upload = (path: string, size: number): ReceivedUpload => ({ path, size, checksum: '0'.repeat(64), filename: 'upload', fields: {}, cleanup: async () => {} })

// ─── Fichiers fabriqués ──────────────────────────────────────────────────────

const aiff = (form = 'AIFF') => Buffer.concat([text('FORM'), u32(200), text(form), Buffer.alloc(200)])

/** Trame ADTS : AAC-LC, 44,1 kHz (`rate` 4), stéréo, `length` octets en tout. */
function adtsFrame({ rate = 4, length = 200 } = {}): Buffer {
  const header = u8(0xFF, 0xF1, 0x40 | (rate << 2), 0x80 | (length >> 11), (length >> 3) & 0xFF, ((length & 7) << 5) | 0x1F, 0xFC)
  return Buffer.concat([header, Buffer.alloc(length - 7, 0x5A)])
}
const adts = (count: number, options: { rate?: number, length?: number } = {}) => Buffer.concat(Array.from({ length: count }, () => adtsFrame(options)))

/** Matroska (DocType « matroska ») : mêmes éléments qu'un WebM. */
function matroska(tracks: Buffer[]): Buffer {
  const header = el(0x1A45DFA3, strEl(0x4282, 'matroska'))
  return Buffer.concat([header, idBytes(0x18538067), u8(0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF), el(0x1654AE6B, ...tracks), el(0x1F43B675, el(0xE7, u8(0)))])
}

const threeGp = (tracks: Buffer[]) => Buffer.concat([ftyp('3gp4', '3gp4', 'isom'), box('moov', ...tracks), box('mdat', Buffer.alloc(64))])

const guid = (value: string) => {
  const [a, b, c, d, e] = value.split('-') as [string, string, string, string, string]
  const swap = (group: string) => group.match(/../g)!.reverse().join('')
  return Buffer.from(swap(a) + swap(b) + swap(c) + d + e, 'hex')
}
const AUDIO_STREAM = guid('F8699E40-5B4D-11CF-A8FD-00805F5C442B')
const VIDEO_STREAM = guid('BC19EFC0-5B4D-11CF-A8FD-00805F5C442B')
const size64 = (value: number) => {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64LE(BigInt(value))
  return buffer
}
const asfObject = (id: Buffer, body: Buffer, size = 24 + body.length) => Buffer.concat([id, size64(size), body])
const asfStream = (type: Buffer) => asfObject(guid('B7DC0791-A9B7-11CF-8EE6-00C00C205365'), Buffer.concat([type, Buffer.alloc(38)]))
const asfEncryption = () => asfObject(guid('2211B3FB-BD23-11D2-B4B7-00A0C955FC6E'), Buffer.alloc(16))
/** Flux décrit seulement dans l'extension de l'en-tête. */
const asfExtension = (type: Buffer) => {
  const properties = asfObject(guid('14E6A5CB-C672-4332-8399-A96952065B5A'), Buffer.concat([Buffer.alloc(64), type]))
  return asfObject(guid('5FBF03B5-A92E-11CF-8EE3-00C00C205365'), Buffer.concat([Buffer.alloc(18), u32le(properties.length), properties]))
}
function asf(objects: Buffer[], announced?: number): Buffer {
  const body = Buffer.concat([u32le(objects.length), u8(1, 2), ...objects])
  return Buffer.concat([asfObject(guid('75B22630-668E-11CF-A6D9-00AA0062CE6C'), body, announced), Buffer.alloc(100)])
}

// ─── Reconnaissance ──────────────────────────────────────────────────────────

describe('formats convertis : reconnaissance', () => {
  it('AIFF, AIFF-C, AMR, CAF, AAC brut (seul ou derrière une balise ID3)', () => {
    expect(detectMimeType(aiff())).toBe('audio/aiff')
    expect(detectMimeType(aiff('AIFC'))).toBe('audio/aiff')
    expect(detectMimeType(Buffer.concat([text('#!AMR\n'), Buffer.alloc(64, 0x3C)]))).toBe('audio/amr')
    expect(detectMimeType(Buffer.concat([text('#!AMR-WB\n'), Buffer.alloc(64, 0x44)]))).toBe('audio/amr')
    expect(detectMimeType(Buffer.concat([text('caff'), u8(0, 1, 0, 0), text('desc'), Buffer.alloc(64)]))).toBe('audio/x-caf')
    expect(detectMimeType(adts(3))).toBe('audio/aac')
    expect(detectMimeType(Buffer.concat([id3([title]), adts(3)]))).toBe('audio/aac')
  })

  it('faux positifs : autre fichier IFF, AMR à plusieurs canaux, CAF inconnu, trames ADTS incohérentes, MP3', () => {
    expect(detectMimeType(aiff('ILBM'))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([text('#!AMR_MC1.0\n'), Buffer.alloc(64)]))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([text('caff'), u8(0, 9), Buffer.alloc(64)]))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([adtsFrame(), adtsFrame({ rate: 3 })]))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([adtsFrame(), Buffer.alloc(300, 0x41)]))).toBeUndefined()
    // Fréquence réservée ; trame annoncée plus courte que son en-tête.
    expect(detectMimeType(adts(3, { rate: 13 }))).toBeUndefined()
    expect(detectMimeType(Buffer.concat([u8(0xFF, 0xF1, 0x50, 0x80, 0x00, 0x1F, 0xFC), Buffer.alloc(200)]))).toBeUndefined()
    expect(detectMimeType(frames(3))).toBe('audio/mpeg')
  })

  it('types acceptés seulement quand le traitement est actif ; genre, extension, conteneur de chacun', () => {
    for (const [mimeType, extension] of Object.entries(CONVERTED_AUDIO_TYPES)) {
      expect(acceptedMimeTypes(false)).not.toContain(mimeType)
      expect(acceptedMimeTypes(true)).toContain(mimeType)
      expect(mediaKindForMime(mimeType)).toBe('AUDIO')
      expect(extensionForMime(mimeType)).toBe(extension)
      const container = convertedAudioContainerFor(mimeType)
      expect(container).not.toBeNull()
      // Brouillon relu depuis la colonne JSON : identique, jamais proposé à la lecture.
      const draft = convertedAudioMetadata(container!)
      expect(audioMetadata(JSON.parse(JSON.stringify(draft)))).toEqual(draft)
      expect(draft).toMatchObject({ playback: 'none', audioCodec: null })
    }
    for (const mimeType of ['audio/mpeg', 'video/x-matroska', 'constructor', '__proto__']) expect(convertedAudioContainerFor(mimeType)).toBeNull()
    expect(possibleMimeTypes('video/x-matroska')).toEqual(['video/x-matroska', 'audio/x-matroska'])
    expect(possibleMimeTypes('video/3gpp')).toEqual(['video/3gpp', 'audio/3gpp'])
    expect(possibleMimeTypes('video/x-ms-wmv')).toEqual(['video/x-ms-wmv', 'audio/x-ms-wma'])
    // Un WebM avec image reste une vidéo servie telle quelle : jamais reclassé en Matroska.
    expect(possibleMimeTypes('video/webm')).toEqual(['video/webm', 'audio/webm'])
  })

  it('le lecteur d\'A1 ne lit aucun format converti', async () => {
    for (const mimeType of Object.keys(CONVERTED_AUDIO_TYPES)) {
      await expect(probeAudio(bufferSource(aiff()), mimeType)).rejects.toMatchObject({ reason: 'unreadable' })
    }
  })
})

// ─── En-tête ASF ─────────────────────────────────────────────────────────────

describe('readAsfHeader (WMA ou WMV)', () => {
  const read = (file: Buffer) => readAsfHeader(bufferSource(file))

  it('son seul, son et image, image décrite dans l\'extension, fichier protégé', async () => {
    expect(await read(asf([asfStream(AUDIO_STREAM)]))).toEqual({ hasAudio: true, hasVideo: false, encrypted: false })
    expect(await read(asf([asfStream(AUDIO_STREAM), asfStream(VIDEO_STREAM)]))).toEqual({ hasAudio: true, hasVideo: true, encrypted: false })
    expect(await read(asf([asfStream(AUDIO_STREAM), asfExtension(VIDEO_STREAM)]))).toMatchObject({ hasVideo: true })
    expect(await read(asf([asfExtension(AUDIO_STREAM), asfStream(AUDIO_STREAM)]))).toMatchObject({ hasAudio: true, hasVideo: false })
    expect(await read(asf([asfEncryption(), asfStream(AUDIO_STREAM)]))).toMatchObject({ encrypted: true })
  })

  it('fichiers hostiles : autre contenu, tailles nulles, énormes ou hors du fichier, objets sans fin', async () => {
    const unreadable = { reason: 'unreadable' }
    await expect(read(Buffer.alloc(10))).rejects.toMatchObject(unreadable)
    await expect(read(Buffer.alloc(500, 0x30))).rejects.toMatchObject(unreadable)
    await expect(read(asf([asfStream(AUDIO_STREAM)], 10_000_000))).rejects.toMatchObject(unreadable)
    await expect(read(asf([asfStream(AUDIO_STREAM)], 0))).rejects.toMatchObject(unreadable)
    const id = guid('B7DC0791-A9B7-11CF-8EE6-00C00C205365')
    await expect(read(asf([asfObject(id, Buffer.alloc(40), 0)]))).rejects.toMatchObject(unreadable)
    await expect(read(asf([asfObject(id, Buffer.alloc(40), 2 ** 52)]))).rejects.toMatchObject(unreadable)
    await expect(read(asf(Array.from({ length: 1200 }, () => asfObject(Buffer.alloc(16, 7), Buffer.alloc(0)))))).rejects.toMatchObject(unreadable)
  })
})

// ─── Reclassement et refus à l'envoi ─────────────────────────────────────────

describe('conteneurs partagés avec la vidéo', () => {
  it('sans image : son ; avec image : vidéo ; en-têtes illisibles : inchangé (la tâche tranche)', async () => {
    const type = (file: Buffer, mimeType: string) => soundOnlyType(bufferSource(file), mimeType)
    expect(await type(matroska([webmAudioTrack()]), 'video/x-matroska')).toBe('audio/x-matroska')
    expect(await type(matroska([webmVideoTrack(), webmAudioTrack()]), 'video/x-matroska')).toBeNull()
    expect(await type(threeGp([aac()]), 'video/3gpp')).toBe('audio/3gpp')
    expect(await type(threeGp([aac()]), 'video/3gpp2')).toBe('audio/3gpp')
    expect(await type(threeGp([trak('vide', videoEntry()), aac()]), 'video/3gpp')).toBeNull()
    expect(await type(asf([asfStream(AUDIO_STREAM)]), 'video/x-ms-wmv')).toBe('audio/x-ms-wma')
    expect(await type(asf([asfStream(AUDIO_STREAM), asfStream(VIDEO_STREAM)]), 'video/x-ms-wmv')).toBeNull()
    for (const mimeType of ['video/x-matroska', 'video/3gpp', 'video/x-ms-wmv']) expect(await type(Buffer.alloc(400, 1), mimeType)).toBeNull()
    expect(await type(matroska([webmAudioTrack()]), 'video/x-msvideo')).toBeNull()
  })

  it('gestionnaires : le gestionnaire vidéo réaffecte, le gestionnaire audio rend un brouillon sans préparation', async () => {
    stubErrors()
    await withFile(matroska([webmAudioTrack()]), async (path) => {
      expect(detectMimeType(matroska([webmAudioTrack()]))).toBe('video/x-matroska')
      await expect(videoHandler.inspect(path, 'video/x-matroska')).rejects.toBeInstanceOf(MediaTypeChange)
      const inspected = await audioHandler.inspect(path, 'audio/x-matroska')
      expect(inspected).toEqual({ width: null, height: null, duration: null, metadata: convertedAudioMetadata('mka') })
      expect((await audioHandler.prepare!(path, 'audio/x-matroska', inspected)).file).toBeNull()
    })
  })

  it('analyse d\'un envoi : son accepté sous son type audio, refusé quand le traitement est inactif', async () => {
    stubErrors()
    const wma = asf([asfStream(AUDIO_STREAM)])
    await withFile(wma, async (path) => {
      expect(await analyzeUpload(upload(path, wma.length), { acceptedTypes: acceptedMimeTypes(true) })).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/x-ms-wma', extension: 'wma' })
      await expect(analyzeUpload(upload(path, wma.length), { acceptedTypes: acceptedMimeTypes(false) })).rejects.toMatchObject({ statusCode: 415, data: { code: 'UNSUPPORTED_TYPE' } })
    })
    // AAC brut derrière une pochette plus grosse que les octets reconnus : MP3 d'abord, reclassé après lecture.
    const hidden = Buffer.concat([id3([title], 5000), adts(5)])
    await withFile(hidden, async (path) => {
      expect(await analyzeUpload(upload(path, hidden.length), { acceptedTypes: acceptedMimeTypes(true) })).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/aac', extension: 'aac' })
      await expect(analyzeUpload(upload(path, hidden.length), { acceptedTypes: acceptedMimeTypes(false) })).rejects.toMatchObject({ statusCode: 415 })
    })
  })

  it('refus à l\'envoi : WMA protégé (415), AAC brut sans suite de trames (422)', async () => {
    stubErrors()
    await withFile(asf([asfEncryption(), asfStream(AUDIO_STREAM)]), async (path) => {
      await expect(audioHandler.inspect(path, 'audio/x-ms-wma')).rejects.toMatchObject({ statusCode: 415, data: { code: 'UNSUPPORTED_TYPE' } })
    })
    await withFile(Buffer.concat([adts(2), Buffer.alloc(500)]), async (path) => {
      await expect(audioHandler.inspect(path, 'audio/aac')).rejects.toMatchObject({ statusCode: 422, data: { code: 'UNREADABLE_FILE' } })
    })
    // Fichier très court : deux trames qui finissent exactement à la fin.
    await withFile(adts(2), async (path) => {
      expect(await audioHandler.inspect(path, 'audio/aac')).toMatchObject({ metadata: { container: 'aac' } })
    })
  })
})

// ─── Règle du rendu AAC ──────────────────────────────────────────────────────

function metadata(fields: Partial<AudioMetadata> & { container: AudioContainer }): AudioMetadata {
  return {
    audioCodec: 'mp3',
    codecs: null,
    sampleRate: 48_000,
    channels: 2,
    bitsPerSample: null,
    bitrate: 128_000,
    durationEstimated: false,
    playback: 'broad',
    hasPicture: false,
    hasTags: false,
    prepared: [],
    metadataKept: false,
    ...fields,
  }
}

const MP3 = metadata({ container: 'mp3' })
const OGG = metadata({ container: 'ogg', audioCodec: 'opus', codecs: 'opus', playback: 'variable' })
const WAV = metadata({ container: 'wav', audioCodec: 'lpcm', bitrate: 1_411_200, bitsPerSample: 16 })

describe('audioRenditionUseful', () => {
  it('auto : lecture variable, sans perte au-dessus de 320 kbit/s', () => {
    expect(audioRenditionUseful(OGG, 'auto')).toBe(true)
    expect(audioRenditionUseful(metadata({ container: 'm4a', audioCodec: 'alac', playback: 'variable' }), 'auto')).toBe(true)
    expect(audioRenditionUseful(WAV, 'auto')).toBe(true)
    expect(audioRenditionUseful(metadata({ container: 'flac', audioCodec: 'flac', bitrate: 700_000 }), 'auto')).toBe(true)
    expect(audioRenditionUseful({ ...WAV, bitrate: null }, 'auto')).toBe(true)
  })

  it('auto : rien pour un MP3, un M4A en AAC (même à 320 kbit/s, conteneur compris), un WAV léger', () => {
    expect(audioRenditionUseful(MP3, 'auto')).toBe(false)
    expect(audioRenditionUseful({ ...MP3, bitrate: 320_000 }, 'auto')).toBe(false)
    expect(audioRenditionUseful(metadata({ container: 'm4a', audioCodec: 'mp4a', codecs: 'mp4a.40.2', bitrate: 323_500 }), 'auto')).toBe(false)
    expect(audioRenditionUseful({ ...WAV, bitrate: 128_000 }, 'auto')).toBe(false)
  })

  it('always, never ; format converti : toujours ; sans métadonnées : jamais', () => {
    expect(audioRenditionUseful(MP3, 'always')).toBe(true)
    expect(audioRenditionUseful(OGG, 'never')).toBe(false)
    for (const container of CONVERTED_AUDIO_CONTAINERS) expect(audioRenditionUseful(convertedAudioMetadata(container), 'never')).toBe(true)
    expect(audioRenditionUseful(null, 'always')).toBe(false)
  })

  it('réglage NUXT_AUDIO_RENDITION : auto par défaut, valeur inconnue signalée', () => {
    const warnings: unknown[] = []
    const resolve = (rendition?: unknown) => resolveVideoProcessingSettings({ audio: { rendition } }, 4, (_code, fields) => warnings.push(fields?.name)).audioRendition
    expect(resolve()).toBe('auto')
    expect(resolve('NEVER')).toBe('never')
    expect(warnings).toEqual([])
    expect(resolve('toujours')).toBe('auto')
    expect(warnings).toEqual(['NUXT_AUDIO_RENDITION'])
  })
})

// ─── Lecture de ffprobe et plan de la tâche ──────────────────────────────────

const sound = (fields: object = {}) => ({ index: 0, codec_type: 'audio', codec_name: 'pcm_s16be', channels: 2, sample_rate: '44100', bits_per_sample: 16, ...fields })
const parse = (streams: object[], format: object = { duration: '60.0', bit_rate: '1411200' }) => parseAudioFfprobe(JSON.stringify({ streams, format }))

describe('parseAudioFfprobe', () => {
  it('son, pochette et balises ; codes de codec du lecteur d\'A1', () => {
    const result = parse([sound(), { index: 1, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 }, tags: { comment: 'Cover (front)' } }], { duration: '60.0004', bit_rate: '1500000', tags: { title: 'Episode' } })
    expect(result).toMatchObject({ duration: 60, audio: { index: 0, codec: 'lpcm', channels: 2, sampleRate: 44_100, bitsPerSample: 16 }, picture: 1, hasTags: true })
    expect(parse([sound({ codec_name: 'pcm_f32le' })]).audio?.codec).toBe('float')
    expect(parse([sound({ codec_name: 'adpcm_ima_qt' })]).audio?.codec).toBe('adpcm')
    expect(parse([sound({ codec_name: 'aac', profile: 'LC' })]).audio).toMatchObject({ codec: 'mp4a', profile: 'LC' })
  })

  it('balises techniques seules, vraie piste vidéo : ni balises ni pochette', () => {
    expect(parse([sound()], { duration: '1', tags: { encoder: 'Lavf61', major_brand: '3gp4' } }).hasTags).toBe(false)
    expect(parse([sound(), { index: 1, codec_type: 'video', codec_name: 'h264' }]).picture).toBeNull()
  })

  it('aucun son identifié, durée absente, sortie invalide', () => {
    expect(parse([{ index: 0, codec_type: 'data' }]).audio).toBeNull()
    // Codec inconnu de ffmpeg : champ absent de la sortie JSON, ou « none ».
    expect(parse([sound({ codec_name: undefined })]).audio).toBeNull()
    expect(parse([sound({ codec_name: 'none' })]).audio).toBeNull()
    expect(parse([sound()], {}).duration).toBeNull()
    expect(() => parseAudioFfprobe('{')).toThrow()
    expect(() => parseAudioFfprobe('{"streams":[]}')).toThrow()
  })
})

function probe(fields: Partial<Omit<AudioFileProbe, 'audio'>> = {}, audio: Partial<NonNullable<AudioFileProbe['audio']>> | null = {}): AudioFileProbe {
  const base = parse([sound()])
  return { ...base, ...fields, audio: audio && { ...base.audio!, ...audio } }
}

const plan = (fields: Partial<AudioPlanInput> = {}) => planAudioJob({
  container: 'aiff',
  metadata: convertedAudioMetadata('aiff'),
  duration: null,
  probe: probe(),
  hasPoster: false,
  mode: 'auto',
  existing: [],
  ...fields,
})

describe('planAudioJob', () => {
  it('format converti : rendu, et pochette s\'il en a une et que le média n\'a pas d\'affiche', () => {
    expect(plan()).toEqual({ failure: null, steps: ['audio'], copy: false, channels: 2, duration: 60, estimated: false })
    expect(plan({ probe: probe({ picture: 1 }) }).steps).toEqual(['audio', 'poster'])
    expect(plan({ probe: probe({ picture: 1 }), hasPoster: true }).steps).toEqual(['audio'])
    // Format accepté tel quel : la pochette a déjà été reprise à l'envoi.
    expect(plan({ container: 'ogg', metadata: OGG, duration: 60, probe: probe({ picture: 1 }) }).steps).toEqual(['audio'])
  })

  it('canaux : mono reste mono, 5.1 devient stéréo', () => {
    expect(plan({ probe: probe({}, { channels: 1 }) }).channels).toBe(1)
    expect(plan({ probe: probe({}, { channels: 6 }) }).channels).toBe(2)
    expect(plan({ probe: probe({}, { channels: null }) }).channels).toBe(2)
  })

  it('copie : AAC courant d\'un format converti seulement', () => {
    const raw = { container: 'aac' as const, metadata: convertedAudioMetadata('aac') }
    const audio = { codec: 'mp4a', profile: 'LC' }
    expect(plan({ ...raw, probe: probe({ bitrate: 128_000 }, audio) }).copy).toBe(true)
    expect(plan({ ...raw, probe: probe({ bitrate: null }, { ...audio, profile: 'HE-AACv2' }) }).copy).toBe(true)
    for (const [fields, other] of [
      [{ bitrate: 400_000 }, audio],
      [{ bitrate: 128_000 }, { ...audio, channels: 6 }],
      [{ bitrate: 128_000 }, { ...audio, sampleRate: 96_000 }],
      [{ bitrate: 128_000 }, { ...audio, profile: 'Main' }],
      [{ bitrate: 128_000 }, { ...audio, profile: null }],
      [{ bitrate: 128_000 }, { codec: 'alac', profile: null }],
    ] as const) expect(plan({ ...raw, probe: probe(fields, other) }).copy).toBe(false)
    expect(plan({ container: 'm4a', metadata: metadata({ container: 'm4a', audioCodec: 'mp4a' }), duration: 60, mode: 'always', probe: probe({ bitrate: 128_000 }, audio) }).copy).toBe(false)
  })

  it('durée de référence : estimée pour l\'AAC brut et l\'AMR, absente pour un Ogg chaîné', () => {
    expect(plan({ container: 'amr', metadata: convertedAudioMetadata('amr') })).toMatchObject({ duration: 60, estimated: true })
    expect(plan({ probe: probe({ duration: null }) })).toMatchObject({ duration: null, estimated: true })
    expect(plan({ container: 'ogg', metadata: OGG, duration: null, probe: probe({ duration: 12 }) })).toMatchObject({ duration: null, steps: ['audio'] })
    expect(plan({ container: 'webm', metadata: { ...OGG, container: 'webm', durationEstimated: true }, duration: 59 })).toMatchObject({ duration: 60, estimated: true })
  })

  it('échecs : aucun son, plus de 24 h ; rendu déjà produit : pas refait', () => {
    expect(plan({ probe: probe({}, null) })).toMatchObject({ failure: 'NO_AUDIO_TRACK', steps: [] })
    expect(plan({ probe: probe({ duration: AUDIO_MAX_DURATION + 1 }) })).toMatchObject({ failure: 'TOO_LONG', steps: [] })
    expect(plan({ existing: ['aac'] }).steps).toEqual([])
    expect(plan({ container: 'mp3', metadata: MP3, duration: 60 }).steps).toEqual([])
  })
})

describe('métadonnées après la tâche', () => {
  it('format converti : codec, canaux et débit de ffprobe ; balises gardées dans l\'original signalées', () => {
    const draft = convertedAudioMetadata('amr')
    expect(probedAudioMetadata(draft, probe({ picture: 1, bitrate: null, duration: 10 }, { codec: 'amrnb', channels: 1, sampleRate: 8000, bitsPerSample: null }), 16_000)).toEqual({
      ...draft,
      audioCodec: 'amrnb',
      sampleRate: 8000,
      channels: 1,
      bitrate: 12_800,
      durationEstimated: true,
      hasPicture: true,
      metadataKept: true,
    })
    expect(probedAudioMetadata(convertedAudioMetadata('aiff'), probe(), 1)).toMatchObject({ durationEstimated: false, metadataKept: false, playback: 'none' })
  })

  it('durée du rendu : reprise quand celle de l\'original était inconnue, estimée ou d\'un format converti', () => {
    const converted = { metadata: { ...convertedAudioMetadata('amr'), durationEstimated: true, bitrate: 12_000 }, duration: 61.96, size: 90_000 }
    expect(renditionDuration(converted, 60)).toEqual({ duration: 60, metadata: { ...converted.metadata, durationEstimated: false, bitrate: 12_000 } })
    expect(renditionDuration({ metadata: { ...OGG, bitrate: null }, duration: null, size: 120_000 }, 10)).toMatchObject({ duration: 10, metadata: { bitrate: 96_000, durationEstimated: false } })
    expect(renditionDuration({ metadata: OGG, duration: 60, size: 1 }, 60.02)).toBeNull()
    expect(renditionDuration(converted, null)).toBeNull()
  })
})

// ─── Arguments de ffmpeg ─────────────────────────────────────────────────────

describe('arguments de ffmpeg et ffprobe pour un son', () => {
  const INPUT = join(tmpdir(), 'source.bin')
  const OUTPUT = join(tmpdir(), 'aac.m4a')
  const args = (fields: Partial<Parameters<typeof audioRenditionArgs>[0]> = {}) => audioRenditionArgs({ input: INPUT, container: 'aiff', output: OUTPUT, audio: 0, copy: false, channels: 2, ...fields })
  const after = (list: string[], name: string) => list[list.indexOf(name) + 1]

  it('un format d\'entrée par conteneur ; format, protocole et décodeurs imposés avant l\'entrée', () => {
    expect(Object.keys(AUDIO_INPUT_FORMATS).sort()).toEqual([...AUDIO_CONTAINERS].sort())
    for (const container of AUDIO_CONTAINERS) {
      for (const list of [args({ container }), audioFfprobeArgs(container, INPUT), audioCoverArgs({ input: INPUT, container, output: OUTPUT, picture: 1 })]) {
        const input = list.slice(0, list.indexOf('-i'))
        expect(after(input, '-f')).toBe(AUDIO_INPUT_FORMATS[container])
        expect(after(input, '-protocol_whitelist')).toBe('file')
        expect(after(input, '-codec_whitelist')!.split(',')).toEqual(expect.arrayContaining(['aac', 'pcm_s16be', 'mjpeg']))
        expect(input.includes('-enable_drefs')).toBe(AUDIO_INPUT_FORMATS[container] === 'mov')
      }
    }
    // Décodeurs rares, jamais relus ou déjà en faute : absents.
    for (const decoder of ['shorten', 'ape', 'tta', 'wavpack', 'dsd_lsbf', 'cook', 'qdm2']) expect(AUDIO_DECODERS).not.toContain(decoder)
  })

  it('rendu : AAC 48 kHz, 128 kbit/s en stéréo, 64 en mono, sans balise, chapitre ni pochette ; index en tête', () => {
    const stereo = args({ audio: 2 })
    expect(stereo).toEqual(expect.arrayContaining(['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000', '-map', '0:2', '-vn', '-sn', '-dn', '-bitexact']))
    expect(after(stereo, '-map_metadata')).toBe('-1')
    expect(after(stereo, '-map_chapters')).toBe('-1')
    expect(after(stereo, '-movflags')).toBe('+faststart')
    expect(after(stereo, '-fs')).toBe(String(MAX_OUTPUT_SIZE))
    const mono = args({ channels: 1 })
    expect(after(mono, '-b:a')).toBe('64k')
    expect(after(mono, '-ac')).toBe('1')
  })

  it('copie : ni débit ni canaux ; pochette copiée sans décodage, taille bornée', () => {
    const copy = args({ container: 'aac', copy: true })
    expect(after(copy, '-c:a')).toBe('copy')
    for (const name of ['-b:a', '-ac', '-ar']) expect(copy).not.toContain(name)
    const cover = audioCoverArgs({ input: INPUT, container: 'aiff', output: OUTPUT, picture: 1 })
    expect(cover).toEqual(expect.arrayContaining(['-map', '0:1', '-c', 'copy', '-frames:v', '1']))
    expect(after(cover, '-fs')).toBe(String(COVER_MAX_SIZE))
  })

  it('jamais une URL ni un chemin relatif', () => {
    for (const input of ['http://example.com/x.aiff', 'source.aiff', 'concat:a|b']) {
      expect(() => args({ input })).toThrow()
      expect(() => audioFfprobeArgs('aiff', input)).toThrow()
    }
  })
})

// ─── Lecture et diffusion ────────────────────────────────────────────────────

describe('sources et diffusion d\'un son avec rendu', () => {
  const rendition = { name: 'aac', mimeType: 'audio/mp4', codecs: 'mp4a.40.2', width: null, height: null, bitrate: 129_000, size: 900 }
  const link = (name: string | null) => (name ? `/r/${name}` : '/original')

  it('le rendu AAC d\'abord, l\'original ensuite s\'il se lit ; format converti : le rendu seul, ou rien', () => {
    const ogg = { kind: 'AUDIO' as const, mimeType: 'audio/ogg', metadata: OGG as never, width: null, height: null, size: 1234 }
    expect(playbackSources(ogg, [rendition], link)).toEqual([
      { url: '/r/aac', type: 'audio/mp4; codecs="mp4a.40.2"', width: null, height: null, bitrate: 129_000, size: 900, rendition: 'aac' },
      { url: '/original', type: 'audio/ogg; codecs="opus"', width: null, height: null, bitrate: 128_000, size: 1234, rendition: null },
    ])
    const wma = { ...ogg, mimeType: 'audio/x-ms-wma', metadata: convertedAudioMetadata('wma') as never }
    expect(playbackSources(wma, [rendition], link).map(source => source.url)).toEqual(['/r/aac'])
    expect(playbackSources(wma, [], link)).toEqual([])
    // Rendu d'un autre genre : ignoré.
    expect(playbackSources(ogg, [{ ...rendition, name: 'h264' }], link).map(source => source.url)).toEqual(['/original'])
  })

  it('adresse du rendu : aac.m4a, rien d\'autre', () => {
    const options = { limits: { maxDimension: 4096, formats: ['jpg', 'png', 'webp', 'avif'] as never } }
    const id = 'cmaudio0001'
    expect(renditionPath({ id, version: 3 }, 'aac')).toBe(`/m/${id}/v3/renditions/aac.m4a`)
    expect(parseDeliveryPath(`${id}/v3/renditions/aac.m4a`, options)).toMatchObject({ target: { kind: 'rendition', name: 'aac', container: 'm4a' } })
    for (const file of ['aac.mp4', 'aac.aac', 'AAC.M4A', 'h264.m4a']) expect(parseDeliveryPath(`${id}/v3/renditions/${file}`, options)).toBeNull()
  })

  it('original d\'un format converti : proposé en téléchargement ; les autres sons s\'ouvrent dans le navigateur', () => {
    for (const mimeType of Object.keys(CONVERTED_AUDIO_TYPES)) {
      expect(AUDIO_CONTAINER_BY_MIME[mimeType]).toBeDefined()
      expect(originalDisposition({ kind: 'AUDIO', mimeType, metadata: null })).toBe('attachment')
    }
    expect(originalDisposition({ kind: 'AUDIO', mimeType: 'audio/ogg', metadata: OGG })).toBe('inline')
    expect(originalDisposition({ kind: 'AUDIO', mimeType: 'audio/mp4', metadata: null })).toBe('inline')
  })

  it('un M4A normal reste lu par le lecteur d\'A1', async () => {
    expect((await probeAudio(bufferSource(m4a()), 'audio/mp4')).metadata).toMatchObject({ audioCodec: 'mp4a', playback: 'broad' })
  })
})
