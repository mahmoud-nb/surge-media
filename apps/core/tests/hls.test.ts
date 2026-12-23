import { execFile, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { videoMetadata, type VideoMetadata } from '../shared/utils/video'
import { HLS_LADDER_SIDES, HLS_RUNG_PROFILES, hlsRungName } from '../shared/utils/video-processing'
import { hlsArgs, hlsFilterGraph, streamRenditionArgs, toneMapFilter } from '../server/lib/video-processing/args'
import type { ProbeResult } from '../server/lib/video-processing/ffprobe'
import {
  alignedSegments,
  averageBitrate,
  hlsRungs,
  MAX_SEGMENTS,
  type MediaPlaylist,
  parseMediaPlaylist,
  parseStreamVariants,
  peakBitrate,
  playlistDuration,
  playlistEnd,
  streamingRungs,
  targetDuration,
  writeMediaPlaylist,
} from '../server/lib/video-processing/hls'
import { type PlanInput, planVideoJob } from '../server/lib/video-processing/plan'
import { runTool, toolEnvironment } from '../server/lib/video-processing/run'
import { resolveVideoProcessingSettings } from '../server/lib/video-processing/settings'
import { logMessage } from '../server/lib/log'
import { probeVideoFile } from '../server/lib/media/video/probe'

/**
 * Streaming adaptatif HLS (phase D4, .claude/architecture-streaming.md) : échelle des définitions, réglages,
 * listes écrites par ffmpeg (analyse stricte, listes hostiles, réécriture), débits annoncés, plan de la tâche,
 * arguments de ffmpeg ; puis, quand ffmpeg est présent, une échelle réelle produite par ces arguments, relue
 * comme le fait le pipeline (sinon ces tests sont signalés « ignorés »).
 */

const LADDER = [...HLS_LADDER_SIDES]

// ─── Échelle ─────────────────────────────────────────────────────────────────

describe('hlsRungs', () => {
  const names = (rungs: ReturnType<typeof hlsRungs>) => rungs.map(rung => `${rung.name} ${rung.width}x${rung.height}`)

  it('source 1080p : quatre définitions, dimensions paires, jamais plus grandes que la source', () => {
    expect(names(hlsRungs(1920, 1080, LADDER, 23))).toEqual(['1080p 1920x1080', '720p 1280x720', '480p 852x480', '360p 640x360'])
  })

  it('vidéo verticale : petit côté = largeur', () => {
    expect(names(hlsRungs(1080, 1920, LADDER, 23))).toEqual(['1080p 1080x1920', '720p 720x1280', '480p 480x852', '360p 360x640'])
  })

  it('source 4K : plafonnée à la plus grande définition de l\'échelle', () => {
    expect(names(hlsRungs(3840, 2160, LADDER, 23))[0]).toBe('1080p 1920x1080')
    expect(names(hlsRungs(3840, 2160, [720, 360], 23))).toEqual(['720p 1280x720', '360p 640x360'])
  })

  it('source entre deux marches : gardée telle quelle en tête, marche trop proche sautée', () => {
    expect(names(hlsRungs(1778, 1000, LADDER, 23))).toEqual(['1000p 1778x1000', '720p 1280x720', '480p 852x480', '360p 640x360'])
    expect(names(hlsRungs(1352, 760, LADDER, 23))).toEqual(['760p 1352x760', '480p 854x480', '360p 640x360'])
    expect(names(hlsRungs(888, 500, LADDER, 23))).toEqual(['500p 888x500', '360p 638x360'])
    // 360 n'est pas sous 85 % de 400 : une seule définition.
    expect(names(hlsRungs(712, 400, LADDER, 23))).toEqual(['400p 712x400'])
    // Dimensions impaires d'un téléphone : arrondies au pair inférieur.
    expect(names(hlsRungs(1081, 721, LADDER, 23))[0]).toBe('720p 1080x720')
  })

  it('réglages : profil de la plus petite définition du tableau qui couvre la marche, CRF décalé et borné', () => {
    const rungs = hlsRungs(1778, 1000, LADDER, 23)
    expect(rungs.map(rung => [rung.maxrate, rung.bufsize, rung.crf])).toEqual([
      [6_000_000, 12_000_000, 23], [3_500_000, 7_000_000, 23], [1_800_000, 3_600_000, 24], [900_000, 1_800_000, 25],
    ])
    expect(hlsRungs(1920, 1080, LADDER, 50).map(rung => rung.crf)).toEqual([50, 50, 51, 51])
    expect(hlsRungs(320, 180, LADDER, 23)[0]).toMatchObject({ name: '180p', maxrate: 900_000 })
    expect(HLS_RUNG_PROFILES.map(profile => hlsRungName(profile.shortSide))).toEqual(['1080p', '720p', '480p', '360p'])
  })

  it('cas limites : échelle vide ou dimensions nulles', () => {
    expect(hlsRungs(1920, 1080, [], 23)).toEqual([])
    expect(hlsRungs(0, 1080, LADDER, 23)).toEqual([])
  })
})

describe('streamingRungs', () => {
  const base = { hls: 'auto' as const, hlsMinDuration: 30, hlsLadder: LADDER, crf: 23 }
  const hd = { width: 1920, height: 1080 }

  it('auto : vidéo d\'au moins 30 s et d\'au moins deux définitions', () => {
    expect(streamingRungs(base, hd, 30)).toHaveLength(4)
    expect(streamingRungs(base, hd, 29.9)).toBeNull()
    expect(streamingRungs(base, hd, null)).toBeNull()
    expect(streamingRungs(base, { width: 712, height: 400 }, 600)).toBeNull()
    expect(streamingRungs({ ...base, hlsMinDuration: 0 }, hd, 1)).toHaveLength(4)
  })

  it('always : toute vidéo, même courte ou à une seule définition ; off : jamais', () => {
    expect(streamingRungs({ ...base, hls: 'always' }, { width: 712, height: 400 }, null)).toHaveLength(1)
    expect(streamingRungs({ ...base, hls: 'always' }, hd, 2)).toHaveLength(4)
    expect(streamingRungs({ ...base, hls: 'off' }, hd, 600)).toBeNull()
  })
})

describe('réglages du streaming', () => {
  it('défauts : auto, 30 s, échelle complète', () => {
    expect(resolveVideoProcessingSettings({}, 4)).toMatchObject({ hls: 'auto', hlsMinDuration: 30, hlsLadder: [1080, 720, 480, 360] })
  })

  it('valeurs de l\'environnement (destr : nombre pour une seule valeur), triées, sans doublon', () => {
    expect(resolveVideoProcessingSettings({ video: { hls: 'ALWAYS', hlsMinDuration: '0', hlsLadder: 720 } }, 4)).toMatchObject({ hls: 'always', hlsMinDuration: 0, hlsLadder: [720] })
    expect(resolveVideoProcessingSettings({ video: { hls: 'off', hlsLadder: ' 360, 1080,360 ' } }, 4)).toMatchObject({ hls: 'off', hlsLadder: [1080, 360] })
  })

  it('valeur invalide : défaut avec un avertissement', () => {
    const warnings: string[] = []
    const settings = resolveVideoProcessingSettings({ video: { hls: 'dash', hlsMinDuration: -1, hlsLadder: '1080,999' } }, 4, (event, ...[fields]) => warnings.push(logMessage(event, fields)))
    expect(settings).toMatchObject({ hls: 'auto', hlsMinDuration: 30, hlsLadder: [1080, 720, 480, 360] })
    expect(warnings).toHaveLength(3)
    expect(warnings.join('\n')).toMatch(/NUXT_VIDEO_HLS .*NUXT_VIDEO_HLS_MIN_DURATION|NUXT_VIDEO_HLS_LADDER/s)
    expect(resolveVideoProcessingSettings({ video: { hlsLadder: ',' } }, 4).hlsLadder).toEqual([1080, 720, 480, 360])
  })
})

// ─── Listes ──────────────────────────────────────────────────────────────────

/** Liste du son écrite par ffmpeg 9.0.2 (`-hls_flags single_file`, fmp4), relevée le 2026-11-28. */
const FFMPEG_AUDIO = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:4
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="audio.mp4",BYTERANGE="776@0"
#EXTINF:4.010667,
#EXT-X-BYTERANGE:65104@776
audio.mp4
#EXTINF:3.989333,
#EXT-X-BYTERANGE:64817@65880
audio.mp4
#EXTINF:2.000000,
#EXT-X-BYTERANGE:32000@130697
audio.mp4
#EXT-X-ENDLIST
`

/** Liste d'une définition (en-tête `INDEPENDENT-SEGMENTS`, fins de ligne Windows). */
const FFMPEG_VIDEO = [
  '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD',
  '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MAP:URI="720p.mp4",BYTERANGE="845@0"',
  '#EXTINF:4.000000,', '#EXT-X-BYTERANGE:728459@845', '720p.mp4',
  '#EXTINF:4.000000,', '#EXT-X-BYTERANGE:765140@729304', '720p.mp4',
  '#EXT-X-ENDLIST', '',
].join('\r\n')

describe('parseMediaPlaylist', () => {
  it('listes de ffmpeg : en-tête d\'initialisation, segments, plages contiguës', () => {
    const audio = parseMediaPlaylist(FFMPEG_AUDIO, 'audio.mp4')
    expect(audio.map).toEqual({ offset: 0, length: 776 })
    expect(audio.segments).toEqual([
      { duration: 4.010667, range: { offset: 776, length: 65104 } },
      { duration: 3.989333, range: { offset: 65880, length: 64817 } },
      { duration: 2, range: { offset: 130697, length: 32000 } },
    ])
    expect(playlistEnd(audio)).toBe(162697)
    expect(playlistDuration(audio)).toBeCloseTo(10, 6)
    expect(targetDuration(audio)).toBe(4)
    expect(parseMediaPlaylist(FFMPEG_VIDEO, '720p.mp4').segments).toHaveLength(2)
  })

  const refused = (text: string, file = 'audio.mp4') => () => parseMediaPlaylist(text, file)
  const lines = FFMPEG_AUDIO.split('\n')
  const without = (index: number) => lines.filter((_, at) => at !== index).join('\n')
  const replaced = (index: number, line: string) => lines.map((value, at) => (at === index ? line : value)).join('\n')

  it('listes hostiles ou cassées : refusées', () => {
    // Autre fichier, chemin, adresse : jamais de segment hors du fichier attendu.
    expect(refused(FFMPEG_AUDIO, '720p.mp4')).toThrow(/initialisation|inattendue/)
    expect(refused(replaced(8, '../audio.mp4'))).toThrow(/inattendue/)
    expect(refused(replaced(8, 'https://exemple.test/audio.mp4'))).toThrow(/inattendue/)
    expect(refused(replaced(8, 'file:///etc/passwd'))).toThrow(/inattendue/)
    // Balises inconnues (chiffrement, variables, discontinuité…).
    expect(refused(replaced(4, '#EXT-X-KEY:METHOD=AES-128,URI="http://127.0.0.1/key"'))).toThrow(/inattendue/)
    expect(refused(replaced(4, '#EXT-X-DEFINE:NAME="x",VALUE="y"'))).toThrow(/inattendue/)
    expect(refused(replaced(3, '#EXT-X-MEDIA-SEQUENCE:5'))).toThrow(/inattendue/)
    // Structure.
    expect(refused(`\uFEFF${FFMPEG_AUDIO}`)).toThrow(/EXTM3U/)
    expect(refused(without(15))).toThrow(/Fin de liste/)
    expect(refused(without(14))).toThrow(/Segment incomplet/)
    expect(refused(without(5))).toThrow(/initialisation absent/)
    expect(refused(`${FFMPEG_AUDIO}audio.mp4\n`)).toThrow(/après la fin/)
    expect(refused(without(7))).toThrow(/sans durée ou sans plage/)
    expect(refused(replaced(6, '#EXTINF:0,'))).toThrow(/Durée/)
    expect(refused(replaced(6, '#EXTINF:-4,'))).toThrow(/Durée/)
    expect(refused(replaced(6, '#EXTINF:4.0'))).toThrow(/Durée/)
    expect(refused(replaced(7, '#EXT-X-BYTERANGE:65104'))).toThrow(/Plage/)
    expect(refused(replaced(7, '#EXT-X-BYTERANGE:65104@777'))).toThrow(/contiguës/)
    expect(refused(replaced(5, '#EXT-X-MAP:URI="audio.mp4",BYTERANGE="776@10"'))).toThrow(/mal placé|contiguës/)
    expect(refused(replaced(5, '#EXT-X-MAP:URI="audio.mp4"'))).toThrow(/initialisation inattendu/)
    expect(refused('#EXTM3U\n#EXT-X-MAP:URI="audio.mp4",BYTERANGE="776@0"\n#EXT-X-ENDLIST\n')).toThrow(/Aucun segment/)
    expect(refused('x'.repeat(5 * 1024 * 1024))).toThrow(/trop longue/)
  })

  it('nombre de segments borné', () => {
    const body = ['#EXTM3U', '#EXT-X-MAP:URI="a.mp4",BYTERANGE="10@0"']
    let offset = 10
    for (let i = 0; i <= MAX_SEGMENTS; i++) {
      body.push('#EXTINF:1,', `#EXT-X-BYTERANGE:1@${offset}`, 'a.mp4')
      offset += 1
    }
    body.push('#EXT-X-ENDLIST')
    expect(() => parseMediaPlaylist(body.join('\n'), 'a.mp4')).toThrow(/Trop de segments/)
  })

  it('réécriture canonique : adresses relatives, balises fixes, relue à l\'identique', () => {
    const list = parseMediaPlaylist(FFMPEG_AUDIO, 'audio.mp4')
    const text = writeMediaPlaylist(list, 'audio.mp4')
    expect(text.split('\n').slice(0, 7)).toEqual([
      '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:4', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MAP:URI="audio.mp4",BYTERANGE="776@0"',
    ])
    expect(text).toContain('#EXTINF:4.010667,\n#EXT-X-BYTERANGE:65104@776\naudio.mp4\n')
    expect(text.endsWith('#EXT-X-ENDLIST\n')).toBe(true)
    expect(parseMediaPlaylist(text, 'audio.mp4')).toEqual(list)
    expect(() => writeMediaPlaylist(list, '../audio.mp4')).toThrow(/Nom de fichier/)
  })
})

// ─── Débits ──────────────────────────────────────────────────────────────────

/** Liste fabriquée : segments (durée, octets) contigus après un en-tête de 100 octets. */
function list(segments: [duration: number, bytes: number][]): MediaPlaylist {
  let offset = 100
  return {
    map: { offset: 0, length: 100 },
    segments: segments.map(([duration, length]) => {
      const segment = { duration, range: { offset, length } }
      offset += length
      return segment
    }),
  }
}

describe('débits annoncés', () => {
  it('pointe : suite de segments de 0,5 à 1,5 fois la durée cible ; moyenne : tous les segments', () => {
    const steady = list([[4, 400_000], [4, 800_000], [4, 400_000]])
    expect(peakBitrate(steady)).toBe(1_600_000)
    expect(averageBitrate(steady)).toBe(Math.ceil(1_600_000 * 8 / 12))
    // Court segment final : jamais seul (il gonflerait la pointe), compté avec le précédent.
    const tail = list([[4, 400_000], [0.1, 100_000]])
    expect(peakBitrate(tail)).toBe(Math.ceil(500_000 * 8 / 4.1))
    // Vidéo plus courte qu'un demi-segment : débit moyen.
    expect(peakBitrate(list([[0.4, 10_000]]))).toBe(200_000)
  })

  it('segments alignés entre définitions : même nombre, mêmes durées à 50 ms près', () => {
    const a = list([[4, 1], [4, 1], [1.5, 1]])
    expect(alignedSegments([a, list([[4.02, 9], [3.98, 9], [1.5, 9]])])).toBe(true)
    expect(alignedSegments([a, list([[4, 1], [4, 1]])])).toBe(false)
    expect(alignedSegments([a, list([[4, 1], [3.9, 1], [1.6, 1]])])).toBe(false)
    expect(alignedSegments([])).toBe(true)
  })
})

describe('parseStreamVariants', () => {
  const variant = {
    name: '720p', type: 'video', width: 1280, height: 720, frameRate: 30, codecs: 'avc1.64001f', bandwidth: 1_600_000,
    averageBandwidth: 1_500_000, segments: 15, size: 11_000_000, checksum: 'abc', fileKey: 'variants/m/hls-x/720p.mp4', playlistKey: 'variants/m/hls-x/720p.m3u8', playlistSize: 760,
  }

  it('définitions enregistrées relues ; entrées invalides ignorées', () => {
    const audio = { ...variant, name: 'audio', type: 'audio', width: null, height: null, frameRate: null, codecs: 'mp4a.40.2' }
    expect(parseStreamVariants([variant, audio])).toEqual([variant, audio])
    // Paquet antérieur à D4-2 (sans taille de liste) : relu, taille inconnue.
    expect(parseStreamVariants([{ ...variant, playlistSize: undefined }])).toEqual([{ ...variant, playlistSize: null }])
    expect(parseStreamVariants([{ ...variant, name: '../x' }, { ...variant, type: 'text' }, { ...variant, size: '1' }, null, 3])).toEqual([])
    expect(parseStreamVariants({ variant })).toEqual([])
  })
})

// ─── Plan ────────────────────────────────────────────────────────────────────

const H264_1080: ProbeResult = {
  formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
  duration: 120,
  bitrate: 8_000_000,
  video: { index: 0, codec: 'avc1', width: 1920, height: 1080, rotation: 0, fps: 30, pixFmt: 'yuv420p', bitDepth: 8, hdr: null, interlaced: false },
  audio: { index: 1, codec: 'mp4a', channels: 2, sampleRate: 48_000 },
  audioStreams: [{ index: 1, codec: 'mp4a', channels: 2, sampleRate: 48_000 }],
  audioIndexes: [1],
  dataStreams: [],
}

const metadataOf = (fields: Partial<VideoMetadata>): VideoMetadata => videoMetadata({
  container: 'mp4', videoCodec: 'avc1', audioCodec: 'mp4a', codecs: 'avc1.640028,mp4a.40.2', hasAudio: true, rotation: 0, bitrate: 8_000_000,
  playback: 'broad', dataTracks: [], prepared: [], hdr: null, rewrites: [], durationEstimated: false, ...fields,
})!

type Overrides = Omit<Partial<PlanInput>, 'settings'> & { settings?: Partial<PlanInput['settings']> }

function plan(overrides: Overrides = {}, video: Partial<NonNullable<ProbeResult['video']>> = {}, probe: Partial<ProbeResult> = {}) {
  const { settings, ...rest } = overrides
  return planVideoJob({
    container: 'mp4',
    metadata: metadataOf({}),
    duration: null,
    probe: { ...H264_1080, ...probe, video: { ...H264_1080.video!, ...video } },
    hasPoster: true,
    settings: { rendition: 'auto', av1: false, maxDuration: 10_800, hls: 'auto', hlsMinDuration: 30, hlsLadder: LADDER, crf: 23, ...settings },
    capabilities: { hdrFilters: true, av1: true },
    existing: [],
    existingStreams: [],
    ...rest,
  })
}

describe('planVideoJob : étape hls', () => {
  it('H.264 1080p de 2 min : streaming seul (l\'original reste la source progressive)', () => {
    const result = plan()
    expect(result.steps).toEqual(['hls'])
    expect(result.target).toBeNull()
    expect(result.hls?.map(rung => rung.name)).toEqual(['1080p', '720p', '480p', '360p'])
  })

  it('HEVC : streaming puis rendu H.264 (tiré du streaming par le pipeline), aux mêmes dimensions', () => {
    const result = plan({ metadata: metadataOf({ videoCodec: 'hvc1', playback: 'variable' }) }, { codec: 'hvc1' })
    expect(result.steps).toEqual(['hls', 'transcode'])
    expect(result.target).toEqual({ width: 1920, height: 1080 })
    expect(result.hls?.[0]).toMatchObject({ width: 1920, height: 1080 })
  })

  it('vidéo courte en auto, streaming désactivé, ou déjà produit : pas d\'étape hls', () => {
    expect(plan({}, {}, { duration: 20 }).steps).toEqual([])
    expect(plan({ settings: { hls: 'off' } }).steps).toEqual([])
    expect(plan({ existingStreams: ['hls'] }).steps).toEqual([])
    expect(plan({ settings: { hls: 'always' } }, {}, { duration: 5 }).steps).toEqual(['hls'])
  })

  it('durée inconnue de ffprobe : celle du média ; en auto, inconnue partout → pas de streaming', () => {
    expect(plan({ duration: 45 }, {}, { duration: null }).steps).toEqual(['hls'])
    expect(plan({ duration: null }, {}, { duration: null }).steps).toEqual([])
  })

  it('HDR : avertissement de conversion aussi quand seul le streaming réencode', () => {
    expect(plan({}, { hdr: 'hlg' })).toMatchObject({ steps: ['hls', 'transcode'], toneMap: true, warnings: ['hdr_converted'] })
    expect(plan({ settings: { rendition: 'never' } }, { hdr: 'pq' })).toMatchObject({ steps: ['hls'], toneMap: true, warnings: ['hdr_converted'] })
  })

  it('trop longue : ni streaming ni rendu, échec TOO_LONG', () => {
    expect(plan({ settings: { maxDuration: 60 } })).toMatchObject({ failure: 'TOO_LONG', steps: [], hls: null })
  })
})

// ─── Arguments de ffmpeg ─────────────────────────────────────────────────────

describe('hlsArgs', () => {
  const rungs = hlsRungs(1920, 1080, [1080, 720], 23)
  const options = {
    input: join(tmpdir(), 'source.mov'),
    container: 'mov' as const,
    outputDir: join(tmpdir(), 'job', 'hls'),
    threads: 64,
    streams: { video: 0, audio: 2 },
    rungs,
    fps: 120,
    toneMap: null,
    preset: 'veryfast' as const,
  }
  const value = (args: string[], name: string) => args[args.indexOf(name) + 1]

  it('graphe : chaîne commune à la taille de la meilleure définition, puis séparation et réduction', () => {
    expect(hlsFilterGraph({ rungs, fps: 120, toneMap: null, video: 3 })).toBe(
      '[0:3]bwdif=mode=send_frame:parity=auto:deint=interlaced,fps=60,scale=1920:1080,setsar=1,format=yuv420p,split=2[r0][s1];'
      + '[s1]scale=1280:720,setsar=1[r1]',
    )
    expect(hlsFilterGraph({ rungs: rungs.slice(0, 1), fps: 30, toneMap: 'hlg', video: 0 })).toBe(
      `[0:0]bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=1920:1080,setsar=1,${toneMapFilter('hlg')}[r0]`,
    )
    expect(() => hlsFilterGraph({ rungs: [], fps: null, toneMap: null, video: 0 })).toThrow()
  })

  it('règles des fichiers hostiles, réglages par définition, multiplexeur HLS', () => {
    const args = hlsArgs(options)
    const input = args.indexOf('-i')
    expect(args.slice(0, input)).toEqual(expect.arrayContaining(['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0']))
    expect(args.indexOf('-protocol_whitelist')).toBeLessThan(input)
    expect(value(args, '-threads')).toBe('16')
    expect(args).toEqual(expect.arrayContaining(['-map', '[r0]', '-map', '[r1]', '-map', '0:2', '-sc_threshold', '0']))
    expect(value(args, '-g')).toBe('120')
    expect(value(args, '-keyint_min')).toBe('120')
    expect(value(args, '-crf:v:1')).toBe('23')
    expect(value(args, '-maxrate:v:0')).toBe('6000000')
    expect(value(args, '-bufsize:v:1')).toBe('7000000')
    expect(value(args, '-var_stream_map')).toBe('v:0,name:1080p v:1,name:720p a:0,name:audio')
    expect(value(args, '-hls_segment_type')).toBe('fmp4')
    expect(value(args, '-hls_flags')).toBe('single_file+independent_segments')
    expect(value(args, '-hls_time')).toBe('4')
    expect(value(args, '-hls_segment_filename')).toBe(`file:${join(options.outputDir, '%v.mp4')}`)
    expect(args.slice(-4)).toEqual(['-f', 'hls', '-y', `file:${join(options.outputDir, '%v.m3u8')}`])
    expect(args).not.toContain('-master_pl_name')
    expect(args).toEqual(expect.arrayContaining(['-map_metadata', '-1', '-sn', '-dn']))
  })

  it('sans son : -an, aucun son dans les variantes ; dossier relatif refusé', () => {
    const args = hlsArgs({ ...options, streams: { video: 0, audio: null } })
    expect(args).toContain('-an')
    expect(value(args, '-var_stream_map')).toBe('v:0,name:1080p v:1,name:720p')
    expect(() => hlsArgs({ ...options, outputDir: 'hls' })).toThrow(/absolute/)
  })

  it('rendu tiré du streaming : copie sans réencodage, deux entrées au format imposé', () => {
    const args = streamRenditionArgs({ video: join(tmpdir(), '1080p.mp4'), audio: join(tmpdir(), 'audio.mp4'), output: join(tmpdir(), 'h264.mp4') })
    expect(args.filter(arg => arg === '-i')).toHaveLength(2)
    expect(args.filter(arg => arg === 'mov')).toHaveLength(2)
    expect(args).toEqual(expect.arrayContaining(['-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', '+faststart']))
    expect(streamRenditionArgs({ video: join(tmpdir(), '1080p.mp4'), audio: null, output: join(tmpdir(), 'h264.mp4') })).not.toContain('1:a:0')
  })
})

// ─── ffmpeg réel ─────────────────────────────────────────────────────────────

const FFMPEG = process.env.NUXT_FFMPEG_PATH || 'ffmpeg'
const hasFfmpeg = spawnSync(FFMPEG, ['-hide_banner', '-version'], { stdio: 'ignore' }).status === 0

const execFileResult = (file: string, args: string[]) => new Promise<{ code: number | null, stderr: string }>((resolve) => {
  execFile(file, args, { env: toolEnvironment(process.env), maxBuffer: 16 * 1024 * 1024 }, (error, _stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stderr })
  })
})

/** Type de la boîte ISO BMFF à `offset`. */
async function boxAt(path: string, offset: number): Promise<string> {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(8)
    await handle.read(header, 0, 8, offset)
    return header.toString('latin1', 4, 8)
  }
  finally {
    await handle.close()
  }
}

describe.skipIf(!hasFfmpeg)('échelle HLS réelle (vidéo fabriquée par lavfi)', { timeout: 120_000 }, () => {
  let dir: string
  const source = () => join(dir, 'source.mp4')

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'surge-media-hls-'))
    // 854 × 480, 25 i/s, 9 s, son : deux définitions (480p, 360p), segments de 4 + 4 + 1 s.
    const result = await execFileResult(FFMPEG, ['-nostdin', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=25:duration=9', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=9',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-threads', '1', '-y', source()])
    if (result.code !== 0) throw new Error(result.stderr)
  })

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('définitions alignées, listes acceptées, fichiers relus par le lecteur de D1, rendu tiré par copie', async () => {
    const rungs = hlsRungs(854, 480, LADDER, 23)
    expect(rungs.map(rung => `${rung.name} ${rung.width}x${rung.height}`)).toEqual(['480p 854x480', '360p 640x360'])
    const outputDir = join(dir, 'hls')
    await mkdir(outputDir)
    const args = hlsArgs({ input: source(), container: 'mp4', outputDir, threads: 2, streams: { video: 0, audio: 1 }, rungs, fps: 25, toneMap: null, preset: 'ultrafast' })
    const progress: number[] = []
    const run = await runTool(FFMPEG, { args, timeoutMs: 100_000, onProgress: seconds => progress.push(seconds) })
    expect(run.code, run.stderrTail).toBe(0)
    expect(progress.at(-1)).toBeGreaterThan(8)

    const lists: MediaPlaylist[] = []
    for (const rung of rungs) {
      const path = join(outputDir, `${rung.name}.mp4`)
      const parsed = parseMediaPlaylist(await readFile(join(outputDir, `${rung.name}.m3u8`), 'utf8'), `${rung.name}.mp4`)
      expect(playlistEnd(parsed)).toBeLessThanOrEqual((await stat(path)).size)
      expect(await boxAt(path, 0)).toBe('ftyp')
      for (const segment of parsed.segments) expect(['styp', 'sidx', 'moof']).toContain(await boxAt(path, segment.range.offset))
      expect(playlistDuration(parsed)).toBeCloseTo(9, 0)
      const probe = await probeVideoFile(path, 'video/mp4')
      expect(probe).toMatchObject({ width: rung.width, height: rung.height })
      expect(probe.metadata).toMatchObject({ videoCodec: 'avc1', hasAudio: false })
      expect(probe.metadata.codecs).toMatch(/^avc1\.[0-9a-f]{6}$/i)
      expect(peakBitrate(parsed)).toBeGreaterThanOrEqual(averageBitrate(parsed))
      lists.push(parsed)
    }
    expect(lists[0]!.segments.map(segment => Math.round(segment.duration))).toEqual([4, 4, 1])
    expect(alignedSegments(lists)).toBe(true)
    const audio = parseMediaPlaylist(await readFile(join(outputDir, 'audio.m3u8'), 'utf8'), 'audio.mp4')
    expect(playlistDuration(audio)).toBeCloseTo(9, 0)

    const output = join(dir, 'h264.mp4')
    const copy = await runTool(FFMPEG, { args: streamRenditionArgs({ video: join(outputDir, '480p.mp4'), audio: join(outputDir, 'audio.mp4'), output }), timeoutMs: 30_000 })
    expect(copy.code, copy.stderrTail).toBe(0)
    const rendition = await probeVideoFile(output, 'video/mp4')
    expect(rendition).toMatchObject({ width: 854, height: 480 })
    expect(rendition.metadata).toMatchObject({ videoCodec: 'avc1', hasAudio: true })
    expect(rendition.duration).toBeCloseTo(9, 0)
  })

  it('sans son : aucune sortie de son', async () => {
    const outputDir = join(dir, 'silent')
    await mkdir(outputDir)
    const rungs = hlsRungs(854, 480, [360], 23)
    const run = await runTool(FFMPEG, { args: hlsArgs({ input: source(), container: 'mp4', outputDir, threads: 1, streams: { video: 0, audio: null }, rungs, fps: 25, toneMap: null, preset: 'ultrafast' }), timeoutMs: 100_000 })
    expect(run.code, run.stderrTail).toBe(0)
    expect(await stat(join(outputDir, '360p.mp4')).then(() => true)).toBe(true)
    expect(await stat(join(outputDir, 'audio.mp4')).then(() => true, () => false)).toBe(false)
  })
})
