import { execFile, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_CONTAINER_BY_MIME, type AudioContainer, type AudioMetadata } from '../shared/utils/audio'
import type { Media } from '../server/generated/prisma/client'
import type { AudioProbe } from '../server/lib/media/audio/probe'
import type { AudioFileProbe } from '../server/lib/video-processing/ffprobe'
import type { JobLease, JobResult } from '../server/lib/video-processing/jobs'

/**
 * Tâche d'un son (audio A2, .claude/architecture-audio-a2.md § 7) avec le vrai ffmpeg : sons **fabriqués pendant le
 * test** par lavfi (2 s), passés à `processAudioJob` ; le service des médias et le stockage sont remplacés, chaque
 * rendu est relu par le lecteur d'A1. Fichiers hostiles : liste HLS déguisée en AIFF, codec hors de la liste permise,
 * fichier tronqué. Sans ffmpeg, ces tests sont signalés « ignorés », jamais réussis en silence.
 */

const FFMPEG = process.env.NUXT_FFMPEG_PATH || 'ffmpeg'
const FFPROBE = process.env.NUXT_FFPROBE_PATH || 'ffprobe'
const hasFfmpeg = spawnSync(FFMPEG, ['-hide_banner', '-version'], { stdio: 'ignore' }).status === 0
  && spawnSync(FFPROBE, ['-hide_banner', '-version'], { stdio: 'ignore' }).status === 0
const encoders = hasFfmpeg ? spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout ?? '' : ''
const hasEncoder = (name: string) => new RegExp(`\\s${name}\\s`).test(encoders)

interface Saved {
  name: string
  probe: AudioProbe
  file: { width: number | null, height: number | null, duration: number | null, codecs: string, bitrate: number | null }
}
const service = vi.hoisted(() => ({ source: '', saved: [] as unknown[], posters: [] as unknown[], completed: 0, posterError: null as Error | null }))

vi.mock('../server/lib/storage', () => ({ useMediaStorage: async () => ({ localPath: () => service.source }) }))
vi.mock('../server/lib/media/service', async () => {
  const { probeAudioFile } = await import('../server/lib/media/audio/probe')
  const { probedAudioMetadata } = await import('../server/lib/video-processing/audio-plan')
  const { isConvertedAudioContainer } = await import('../shared/utils/audio')
  return {
    findMedia: async () => null,
    applyAudioProbeResult: async (media: Media, _lease: unknown, probe: AudioFileProbe) => {
      const metadata = media.metadata as unknown as AudioMetadata
      return isConvertedAudioContainer(metadata.container) && probe.audio ? { ...media, duration: probe.duration, metadata: probedAudioMetadata(metadata, probe, media.size) } : media
    },
    saveRendition: async (media: Media, _lease: unknown, name: string, path: string, file: unknown) => {
      service.saved.push({ name, probe: await probeAudioFile(path, 'audio/mp4'), file })
      return media
    },
    setServerPoster: async (media: Media, _lease: unknown, path: string) => {
      if (service.posterError) throw service.posterError
      const { format, width } = await sharp(path).metadata()
      service.posters.push({ format, width })
      return media
    },
    completeProcessingJob: async () => { service.completed++ },
  }
})

const { convertedAudioMetadata } = await import('../server/lib/media/audio/converted')
const { probeAudioFile } = await import('../server/lib/media/audio/probe')
const { AUDIO_INPUT_FORMATS, audioRenditionArgs } = await import('../server/lib/video-processing/args')
const { processAudioJob } = await import('../server/lib/video-processing/audio-job')
const { runAudioFfprobe } = await import('../server/lib/video-processing/ffprobe')
const { runTool, toolEnvironment, VideoToolError } = await import('../server/lib/video-processing/run')
const { resolveVideoProcessingSettings } = await import('../server/lib/video-processing/settings')

const settings = { ...resolveVideoProcessingSettings({ ffmpegPath: FFMPEG, ffprobePath: FFPROBE }, 4, () => {}) }

const run = (file: string, args: string[]) => new Promise<{ code: number, stdout: string, stderr: string }>((resolve) => {
  execFile(file, args, { env: toolEnvironment(process.env), maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr })
  })
})

let dir: string
const file = (name: string) => join(dir, name)
const tone = (seconds = 2, layout = 'stereo') => ['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`, '-ac', layout === 'mono' ? '1' : layout === '5.1' ? '6' : '2']

/** Fabrique un son avec lavfi (jamais permis par les constructeurs d'arguments). */
async function generate(name: string, args: string[]): Promise<string> {
  const result = await run(FFMPEG, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-y', file(name)])
  if (result.code !== 0) throw new Error(`génération de ${name} : ${result.stderr}`)
  return file(name)
}

/** Lance la tâche du son `path` et rend ce qu'elle a enregistré. */
async function job(path: string, mimeType: string, fields: Partial<Media> = {}): Promise<{ result: JobResult, saved: Saved[] }> {
  const container = AUDIO_CONTAINER_BY_MIME[mimeType] as AudioContainer
  const inspected = fields.metadata === undefined && mimeType in { 'audio/ogg': 1, 'audio/wav': 1, 'audio/flac': 1, 'audio/mp4': 1 }
    ? await probeAudioFile(path, mimeType)
    : null
  const metadata = inspected?.metadata ?? convertedAudioMetadata(container as Parameters<typeof convertedAudioMetadata>[0])
  const media = { id: 'cmaudio0001', kind: 'AUDIO', mimeType, metadata, duration: inspected?.duration ?? null, size: (await readFile(path)).length, posterKey: null, ...fields } as unknown as Media
  const lease = { id: 'job1', mediaId: media.id, sourceKey: 'k', workerId: 'w', attempts: 0, result: { steps: [], warnings: [], renditions: [] } } as unknown as JobLease
  const work = await mkdtemp(join(dir, 'job-'))
  service.source = path
  service.saved = []
  service.posters = []
  service.completed = 0
  const progress = { step: vi.fn(), progress: vi.fn(), stop: vi.fn(async () => {}) }
  await processAudioJob(lease, media, { settings, capabilities: {} as never, dir: work, signal: new AbortController().signal, progress })
  expect(service.completed).toBe(1)
  expect(progress.stop).toHaveBeenCalledTimes(1)
  return { result: lease.result, saved: service.saved as Saved[] }
}

describe.skipIf(!hasFfmpeg)('tâche d\'un son avec ffmpeg', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'surge-media-audio-ffmpeg-'))
    await mkdir(dir, { recursive: true })
    await sharp({ create: { width: 320, height: 320, channels: 3, background: '#336699' } }).jpeg().toFile(file('cover.jpg'))
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))
  beforeEach(() => {
    service.posterError = null
  })

  it('formats convertis (AIFF, WMA, CAF, Matroska, 3GP) → M4A en AAC lu par le lecteur d\'A1, sans balise', async () => {
    const samples: [string, string, string[]][] = [
      ['a.aiff', 'audio/aiff', ['-c:a', 'pcm_s16be']],
      ['a.wma', 'audio/x-ms-wma', ['-c:a', 'wmav2', '-b:a', '128k', '-f', 'asf']],
      ['a.caf', 'audio/x-caf', ['-c:a', 'alac']],
      ['a.mka', 'audio/x-matroska', ['-c:a', 'ac3']],
      ['a.3gp', 'audio/3gpp', ['-c:a', 'aac', '-f', '3gp']],
      ...(hasEncoder('libopencore_amrnb') ? [['a.amr', 'audio/amr', ['-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k']] as [string, string, string[]]] : []),
    ]
    for (const [name, mimeType, codec] of samples) {
      const path = await generate(name, [...tone(), '-metadata', 'title=Secret title', '-metadata', 'comment=48.85,2.35', ...codec])
      const { result, saved } = await job(path, mimeType)
      expect(saved, name).toHaveLength(1)
      const { probe, file: fields } = saved[0]!
      expect(probe.metadata, name).toMatchObject({ audioCodec: 'mp4a', codecs: 'mp4a.40.2', playback: 'broad', hasTags: false, hasPicture: false, channels: name === 'a.amr' ? 1 : 2 })
      expect(Math.abs(probe.duration! - 2), name).toBeLessThan(0.3)
      expect(fields).toEqual({ width: null, height: null, duration: probe.duration, codecs: 'mp4a.40.2', bitrate: probe.metadata.bitrate })
      expect(result).toMatchObject({ steps: ['audio'], warnings: [] })
    }
  })

  it('le rendu ne garde ni titre, ni commentaire, ni nom d\'outil, et place son index en tête', async () => {
    const path = await generate('tags.aiff', [...tone(), '-metadata', 'title=Secret title', '-write_id3v2', '1', '-c:a', 'pcm_s16be'])
    const output = file('tags.m4a')
    expect((await runTool(FFMPEG, { args: audioRenditionArgs({ input: path, container: 'aiff', output, audio: 0, copy: false, channels: 2 }), timeoutMs: 30_000 })).code).toBe(0)
    const bytes = await readFile(output)
    expect(bytes.includes('Secret')).toBe(false)
    expect(bytes.includes('Lavf')).toBe(false)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  })

  it('AAC brut : copié sans réencodage (mêmes trames), mono et 5.1', async () => {
    const raw = await generate('raw.aac', [...tone(), '-c:a', 'aac', '-b:a', '96k'])
    const { saved } = await job(raw, 'audio/aac')
    expect(saved[0]!.probe.metadata).toMatchObject({ audioCodec: 'mp4a', channels: 2, sampleRate: 48_000 })
    // Trames copiées : la somme de contrôle des paquets est celle de l'original.
    const packets = async (path: string) => (await run(FFMPEG, ['-v', 'error', '-i', path, '-map', '0:a', '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-f', 'streamhash', '-hash', 'md5', '-'])).stdout.trim()
    const output = file('copy.m4a')
    await runTool(FFMPEG, { args: audioRenditionArgs({ input: raw, container: 'aac', output, audio: 0, copy: true, channels: 2 }), timeoutMs: 30_000 })
    const direct = (await run(FFMPEG, ['-v', 'error', '-i', output, '-map', '0:a', '-c', 'copy', '-f', 'streamhash', '-hash', 'md5', '-'])).stdout.trim()
    expect(direct).not.toBe('')
    expect(direct).toBe(await packets(raw))

    expect((await job(await generate('mono.aiff', tone(2, 'mono')), 'audio/aiff')).saved[0]!.probe.metadata.channels).toBe(1)
    expect((await job(await generate('six.mka', [...tone(2, '5.1'), '-c:a', 'ac3']), 'audio/x-matroska')).saved[0]!.probe.metadata.channels).toBe(2)
  })

  it('formats lus selon le navigateur ou lourds (Opus, FLAC, WAV) : rendu AAC, bien plus léger qu\'un WAV', async () => {
    const wav = await generate('a.wav', [...tone(4), '-c:a', 'pcm_s16le'])
    const { saved } = await job(wav, 'audio/wav')
    const size = (await readFile(wav)).length
    expect(saved[0]!.file.bitrate! * 4 / 8).toBeLessThan(size / 5)
    expect((await job(await generate('a.flac', [...tone(), '-c:a', 'flac']), 'audio/flac', {})).result.steps.length).toBeLessThanOrEqual(1)
    if (hasEncoder('libopus')) {
      expect((await job(await generate('a.ogg', [...tone(), '-c:a', 'libopus']), 'audio/ogg')).saved[0]!.probe.metadata.audioCodec).toBe('mp4a')
    }
  })

  it('pochette d\'un format converti : reprise comme affiche ; illisible : avertissement, la tâche réussit', async () => {
    const path = await generate('cover.aiff', [...tone(), '-i', file('cover.jpg'), '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-write_id3v2', '1', '-c:a', 'pcm_s16be'])
    const { result } = await job(path, 'audio/aiff')
    expect(service.posters).toEqual([{ format: 'jpeg', width: 320 }])
    expect(result).toMatchObject({ steps: ['audio', 'poster'], warnings: [] })
    // Affiche déjà posée : pas de reprise.
    expect((await job(path, 'audio/aiff', { posterKey: 'posters/x.jpg' })).result.steps).toEqual(['audio'])

    service.posterError = new Error('image refusée')
    const errors = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect((await job(path, 'audio/aiff')).result.warnings).toEqual(['poster_failed'])
    }
    finally {
      errors.mockRestore()
    }
  })

  it('paroles ou sous-titres joints au son : ignorés, jamais une cause d\'échec', async () => {
    await writeFile(file('lyrics.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n')
    for (const subtitles of ['srt', 'ass', 'webvtt']) {
      const path = await generate(`${subtitles}.mka`, [...tone(), '-i', file('lyrics.srt'), '-map', '0:a', '-map', '1:s', '-c:a', 'flac', '-c:s', subtitles])
      expect((await job(path, 'audio/x-matroska')).saved, subtitles).toHaveLength(1)
    }
  })

  it('fichiers sans son ou endommagés : échec nommé, rien d\'enregistré', async () => {
    // Matroska qui ne porte que des sous-titres.
    await writeFile(file('subtitles.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n')
    const mute = await generate('mute.mka', ['-i', file('subtitles.srt'), '-c:s', 'srt', '-f', 'matroska'])
    await expect(job(mute, 'audio/x-matroska')).rejects.toMatchObject({ code: 'NO_AUDIO_TRACK' })
    await writeFile(file('junk.aiff'), Buffer.concat([Buffer.from('FORM\0\0\x10\0AIFF'), Buffer.alloc(4096, 0x41)]))
    await expect(job(file('junk.aiff'), 'audio/aiff')).rejects.toMatchObject({ code: 'UNREADABLE' })
    // Coupé en route : ffmpeg réussit, mais la durée obtenue trahit la perte.
    const long = await generate('long.wma', [...tone(20), '-c:a', 'wmav2', '-b:a', '128k', '-f', 'asf'])
    await copyFile(long, file('cut.wma'))
    await truncate(file('cut.wma'), Math.floor((await readFile(long)).length / 2))
    await expect(job(file('cut.wma'), 'audio/x-ms-wma')).rejects.toMatchObject({ code: 'CONVERSION_FAILED' })
    expect(service.saved).toEqual([])
    expect(service.completed).toBe(0)
  })

  it('codec hors de la liste permise : refusé par ffprobe et par ffmpeg', async () => {
    const path = await generate('tta.mka', [...tone(), '-c:a', 'tta'])
    await expect(job(path, 'audio/x-matroska')).rejects.toMatchObject({ code: 'UNREADABLE' })
    const output = file('tta.m4a')
    const result = await runTool(FFMPEG, { args: audioRenditionArgs({ input: path, container: 'mka', output, audio: 0, copy: false, channels: 2 }), timeoutMs: 30_000 })
    expect(result.code).not.toBe(0)
  })

  it('liste HLS déguisée en son : refusée quel que soit le format imposé, aucune requête', async () => {
    const hits: string[] = []
    const server = createServer((request, response) => {
      hits.push(request.url ?? '')
      response.statusCode = 404
      response.end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/segment.aac`
      const secret = await generate('secret.aac', [...tone(), '-c:a', 'aac'])
      const playlist = (target: string) => `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10.0,\n${target}\n#EXT-X-ENDLIST\n`
      await writeFile(file('hostile-http.m3u8'), playlist(url))
      await writeFile(file('hostile-local.m3u8'), playlist(`file:${secret}`))
      // Témoin, hors des protections : la requête part bien.
      await run(FFPROBE, ['-v', 'error', '-protocol_whitelist', 'file,http,tcp', '-show_format', file('hostile-http.m3u8')])
      expect(hits.length).toBeGreaterThan(0)
      hits.length = 0
      await Promise.all(['hostile-http.m3u8', 'hostile-local.m3u8'].flatMap(name => (Object.keys(AUDIO_INPUT_FORMATS) as AudioContainer[]).map(async (container) => {
        const probing = runAudioFfprobe(settings, container, file(name))
        // Le lecteur FLAC de ffmpeg accepte tout, sans rien y trouver (l'envoi a déjà contrôlé la signature).
        if (container === 'flac') expect(await probing).toMatchObject({ duration: null, audio: { channels: null, sampleRate: null } })
        else await expect(probing, `${name} ${container}`).rejects.toBeInstanceOf(VideoToolError)
      })))
      expect(hits).toEqual([])
    }
    finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
})
