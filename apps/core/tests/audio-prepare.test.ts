import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_PREPARATIONS, audioMetadata } from '../shared/utils/audio'
import { hasPosterImage, POSTER_KINDS } from '../shared/utils/media'
import { AUDIO_TEXT_TRACK_KINDS, TEXT_TRACK_KINDS, textTrackKindsFor } from '../shared/utils/text-tracks'
import { rewriteId3 } from '../server/lib/media/audio/id3-rewrite'
import { oggCrc } from '../server/lib/media/audio/ogg'
import { parseAudioPreparation, prepareAudio } from '../server/lib/media/audio/prepare'
import { planOgg } from '../server/lib/media/audio/prepare-ogg'
import { voidElement } from '../server/lib/media/audio/prepare-webm'
import { probeAudio } from '../server/lib/media/audio/probe'
import type { AudioRewrite } from '../server/lib/media/audio/rewrite'
import { deliveryReloadNeeded } from '../server/lib/media/delivery'
import { audioHandler } from '../server/lib/media/handlers/audio'
import { createMedia, setMediaPoster } from '../server/lib/media/service'
import { addTextTrack, updateTextTrack } from '../server/lib/media/tracks'
import type { ReceivedUpload } from '../server/lib/media/upload'
import { hasDerivedFiles } from '../server/lib/media/variants'
import { plannedSource } from '../server/lib/media/video/prepare'
import { bufferSource } from '../server/lib/media/video/source'
import {
  aac,
  block,
  box,
  chunk,
  cover,
  el,
  flac,
  floatEl,
  frames,
  fullBox,
  id3,
  id3Frame,
  id3v1,
  itunes,
  m4a,
  oggPage,
  opusFile,
  opusHead,
  opusTags,
  pcmFormat,
  strEl,
  syncsafe,
  text,
  title,
  u16,
  u32,
  u32le,
  u8,
  uintEl,
  vorbisComment,
  vorbisComments,
  vorbisId,
  vorbisSetup,
  wav,
  webmAudioTrack,
  xingFrame,
} from './fixtures/audio'

/**
 * Audio, partie A1-2 (.claude/architecture-audio.md § 7, DA5, DA6, DA8) : retrait des métadonnées par liste de
 * conservation, format par format (MP3, FLAC, Ogg, WAV, M4A, WebM), vérification et idempotence, cas gardés tels
 * quels, pochette reprise comme affiche, pistes de texte et affiche ouvertes aux sons.
 */

const { stored } = vi.hoisted(() => ({ stored: new Map<string, Buffer>() }))

vi.mock('../server/lib/storage', () => ({
  useMediaStorage: async () => ({
    put: async (key: string, content: AsyncIterable<Buffer>) => {
      const chunks: Buffer[] = []
      for await (const part of content) chunks.push(Buffer.from(part))
      stored.set(key, Buffer.concat(chunks))
    },
    delete: async (key: string) => {
      stored.delete(key)
    },
  }),
}))
vi.mock('../server/lib/media/cache', async importOriginal => ({ ...await importOriginal<object>(), mediaChanged: async () => {} }))
vi.mock('../server/lib/media/variants', async importOriginal => ({ ...await importOriginal<object>(), pregenerateVariants: () => {} }))

function createError(input: { statusCode: number, statusMessage: string, data?: unknown }): Error {
  return Object.assign(new Error(input.statusMessage), input)
}

beforeEach(() => {
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('useRuntimeConfig', () => ({ media: { audioPrepare: 'metadata', processing: { concurrency: 1, queue: 10 } } }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  stored.clear()
})

// ─── Outils ──────────────────────────────────────────────────────────────────

const probe = (file: Buffer, mimeType: string) => probeAudio(bufferSource(file), mimeType)

async function bytesOf(file: Buffer, rewrite: Pick<AudioRewrite, 'pieces' | 'size'>): Promise<Buffer> {
  const source = plannedSource(bufferSource(file), rewrite)
  return source.read(0, source.size)
}

/** Prépare `file` et renvoie le plan vérifié et les octets du fichier préparé. */
async function prepared(file: Buffer, mimeType: string) {
  const outcome = await prepareAudio(bufferSource(file), mimeType)
  if (outcome.status !== 'prepared') throw new Error(`not prepared: ${JSON.stringify(outcome)}`)
  const output = await bytesOf(file, outcome.rewrite)
  expect(output.length).toBe(outcome.rewrite.size)
  // Idempotence : le fichier préparé n'a plus rien à retirer.
  expect(await prepareAudio(bufferSource(output), mimeType)).toEqual({ status: 'unchanged' })
  return { rewrite: outcome.rewrite, probe: outcome.probe, output }
}

/** Identifiants des trames d'une balise ID3v2.4. */
function id3v24Frames(tag: Buffer): string[] {
  expect(tag.toString('latin1', 0, 3)).toBe('ID3')
  expect(tag[3]).toBe(4)
  const end = 10 + ((tag[6]! << 21) | (tag[7]! << 14) | (tag[8]! << 7) | tag[9]!)
  const ids: string[] = []
  for (let position = 10; position + 10 <= end;) {
    const id = tag.toString('latin1', position, position + 4)
    if (id.charCodeAt(0) === 0) break
    ids.push(id)
    position += 10 + ((tag[position + 4]! << 21) | (tag[position + 5]! << 14) | (tag[position + 6]! << 7) | tag[position + 7]!)
  }
  return ids
}

/** Chaque page Ogg du fichier a un CRC valide ; renvoie le nombre de pages. */
function checkOggPages(file: Buffer): number {
  let pages = 0
  for (let offset = 0; offset < file.length; pages++) {
    expect(file.toString('latin1', offset, offset + 4)).toBe('OggS')
    const segments = file[offset + 26]!
    let length = 27 + segments
    for (let index = 0; index < segments; index++) length += file[offset + 27 + index]!
    const page = Buffer.from(file.subarray(offset, offset + length))
    const crc = page.readUInt32LE(22)
    page.writeUInt32LE(0, 22)
    expect(oggCrc(page)).toBe(crc)
    offset += length
  }
  return pages
}

/** Bloc FLAC `PICTURE` (contenu) : type, type MIME, description vide, dimensions, données. */
function pictureBody(data: Buffer, type = 3): Buffer {
  const mime = text('image/png')
  return Buffer.concat([u32(type), u32(mime.length), mime, u32(0), u32(1), u32(1), u32(24), u32(0), u32(data.length), data])
}

const COVER = Buffer.alloc(120, 0xAB)
const txxx = id3Frame('TXXX', Buffer.concat([u8(3), text('purchase\0'), text('store-4812')]))
const priv = id3Frame('PRIV', Buffer.concat([text('com.example\0'), Buffer.alloc(16, 7)]))
const tdrc = id3Frame('TDRC', Buffer.concat([u8(3), text('2024-05-01')]))
const ape = () => Buffer.concat([Buffer.alloc(32), text('APETAGEX'), u32le(2000), u32le(64), u32le(0), u32le(0), Buffer.alloc(8)])

// ─── Réglage ─────────────────────────────────────────────────────────────────

describe('NUXT_MEDIA_AUDIO_PREPARE', () => {
  it('metadata (défaut), none ; valeur inconnue signalée, metadata retenu', () => {
    expect(parseAudioPreparation(undefined)).toEqual({ metadata: true })
    expect(parseAudioPreparation('')).toEqual({ metadata: true })
    expect(parseAudioPreparation(' Metadata ')).toEqual({ metadata: true })
    expect(parseAudioPreparation('none')).toEqual({ metadata: false })
    const warn = vi.fn()
    expect(parseAudioPreparation('all', warn)).toEqual({ metadata: true })
    expect(warn).toHaveBeenCalledOnce()
  })
})

// ─── MP3 ─────────────────────────────────────────────────────────────────────

describe('préparation : MP3', () => {
  it('balise ID3v2.4 réduite aux trames conservées, pochette rendue, balises de fin et octets parasites retirés', async () => {
    const audio = Buffer.concat([xingFrame(20), frames(19)])
    const file = Buffer.concat([id3([title, txxx, priv, tdrc, id3Frame('APIC', Buffer.concat([u8(0), text('image/png\0'), u8(3), text('\0'), COVER]))], 200), Buffer.alloc(30, 0x11), audio, ape(), id3v1()])
    const { rewrite, probe: after, output } = await prepared(file, 'audio/mpeg')
    expect(rewrite.removed).toEqual(expect.arrayContaining(['TXXX', 'PRIV', 'TDRC', 'APIC', 'APEv2', 'ID3v1', 'data']))
    expect(rewrite.cover).toEqual({ type: 3, data: COVER })
    expect(rewrite.operations).toEqual(['metadata'])
    // Balise refaite (titre seul), puis le son à l'identique.
    const tagLength = output.length - audio.length
    expect(id3v24Frames(output.subarray(0, tagLength))).toEqual(['TIT2'])
    expect(output.subarray(tagLength).equals(audio)).toBe(true)
    expect(after.metadata).toMatchObject({ hasTags: true, hasPicture: false, container: 'mp3', durationEstimated: false })
    expect(after.duration).toBe((await probe(file, 'audio/mpeg')).duration)
  })

  it('aucune trame conservée : plus de balise du tout', async () => {
    const audio = frames(12)
    const { output, rewrite } = await prepared(Buffer.concat([id3([priv], 50), audio]), 'audio/mpeg')
    expect(output.equals(audio)).toBe(true)
    expect(rewrite.cover).toBeNull()
  })

  it('rien à retirer (au plus du bourrage) : fichier gardé tel quel', async () => {
    expect(await prepareAudio(bufferSource(Buffer.concat([id3([title], 500), frames(8)])), 'audio/mpeg')).toEqual({ status: 'unchanged' })
    expect(await prepareAudio(bufferSource(frames(8)), 'audio/mpeg')).toEqual({ status: 'unchanged' })
  })

  it('rewriteId3 : ID3v2.2 converti, sous-trames des chapitres filtrées, trames compressées retirées', () => {
    // v2.2 : identifiants de trois lettres, tailles sur trois octets.
    const v22Frame = (id: string, data: Buffer) => Buffer.concat([text(id), u8((data.length >> 16) & 0xFF, (data.length >> 8) & 0xFF, data.length & 0xFF), data])
    const v22Body = Buffer.concat([v22Frame('TT2', Buffer.concat([u8(0), text('Old'), u8(0)])), v22Frame('TCM', Buffer.concat([u8(0), text('Composer')]))])
    const v22 = Buffer.concat([text('ID3'), u8(2, 0, 0), syncsafe(v22Body.length), v22Body])
    const result = rewriteId3([v22])
    expect(id3v24Frames(result.tag!)).toEqual(['TIT2'])
    expect(result.removed).toEqual(expect.arrayContaining(['TCM']))

    // v2.3 : chapitre avec un titre (gardé) et une adresse (retirée) ; trame compressée (drapeau 0x0080) retirée.
    const chapter = id3Frame('CHAP', Buffer.concat([text('ch1\0'), u32(0), u32(5000), u32(0), u32(0), id3Frame('TIT2', Buffer.concat([u8(3), text('Intro')])), id3Frame('WXXX', Buffer.concat([u8(3), text('\0https://example.com')]))]))
    const compressed = Buffer.concat([text('TPE1'), u32(8), u16(0x0080), Buffer.alloc(8, 1)])
    const v23 = id3([title, chapter, compressed])
    const filtered = rewriteId3([v23])
    expect(id3v24Frames(filtered.tag!)).toEqual(['TIT2', 'CHAP'])
    expect(filtered.removed).toEqual(expect.arrayContaining(['CHAP/WXXX', 'TPE1']))
    // Positions en octets d'un chapitre : inconnues après réécriture.
    expect(filtered.tag!.includes(Buffer.from([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]))).toBe(true)
  })
})

// ─── FLAC ────────────────────────────────────────────────────────────────────

describe('préparation : FLAC', () => {
  it('commentaires filtrés, PICTURE et bourrage retirés, dernier bloc marqué', async () => {
    const comments = block(4, vorbisComments(['TITLE=Song', 'ARTIST=Band', 'ENCODER=Lavf61', 'LOCATION=Paris']))
    const file = flac({ blocks: [comments, block(6, pictureBody(COVER)), block(2, Buffer.alloc(20, 3)), block(1, Buffer.alloc(300))] })
    const { rewrite, probe: after, output } = await prepared(file, 'audio/flac')
    expect(rewrite.removed).toEqual(expect.arrayContaining(['ENCODER', 'LOCATION', 'PICTURE', 'APPLICATION', 'padding']))
    expect(rewrite.cover).toEqual({ type: 3, data: COVER })
    expect(output.toString('latin1', 0, 4)).toBe('fLaC')
    // STREAMINFO (pas le dernier), puis VORBIS_COMMENT (dernier), puis les trames.
    expect(output[4]).toBe(0x00)
    const comment = 4 + 4 + 34
    expect(output[comment]).toBe(0x84)
    expect(output.toString('latin1')).toContain('TITLE=Song')
    expect(output.toString('latin1')).not.toContain('Lavf61')
    expect(after.metadata).toMatchObject({ hasTags: true, hasPicture: false, sampleRate: 44_100, channels: 2 })
    expect(after.duration).toBe(2)
  })

  it('balise ID3 devant le FLAC retirée ; seuls des champs conservés et du bourrage : tel quel', async () => {
    const tagged = Buffer.concat([id3([title]), flac({ blocks: [block(4, vorbisComments(['TITLE=Song']))] })])
    const { output } = await prepared(tagged, 'audio/flac')
    expect(output.toString('latin1', 0, 4)).toBe('fLaC')
    const clean = flac({ blocks: [block(4, vorbisComments(['TITLE=Song'])), block(1, Buffer.alloc(100))] })
    expect(await prepareAudio(bufferSource(clean), 'audio/flac')).toEqual({ status: 'unchanged' })
  })
})

// ─── Ogg ─────────────────────────────────────────────────────────────────────

describe('préparation : Ogg', () => {
  const picture = `METADATA_BLOCK_PICTURE=${pictureBody(COVER).toString('base64')}`

  it('Opus : même taille, commentaires refaits et complétés de zéros, pochette rendue, CRC recalculés', async () => {
    const file = opusFile({ tags: opusTags(['TITLE=Episode', 'ENCODER=Lavf61', 'LOCATION=Paris', picture]) })
    const { rewrite, probe: after, output } = await prepared(file, 'audio/ogg')
    expect(output.length).toBe(file.length)
    expect(rewrite.removed).toEqual(expect.arrayContaining(['ENCODER', 'LOCATION', 'METADATA_BLOCK_PICTURE']))
    expect(rewrite.cover).toEqual({ type: 3, data: COVER })
    expect(checkOggPages(output)).toBe(3)
    expect(output.toString('latin1')).toContain('TITLE=Episode')
    expect(output.toString('latin1')).not.toContain('Paris')
    expect(after.metadata).toMatchObject({ audioCodec: 'opus', hasTags: true, hasPicture: false })
    // Pages audio copiées telles quelles.
    expect(output.subarray(output.length - 200).equals(file.subarray(file.length - 200))).toBe(true)
  })

  it('Vorbis : un commentaire de bourrage garde la taille du paquet', async () => {
    const file = Buffer.concat([
      oggPage([vorbisId()], { serial: 3, bos: true }),
      oggPage([vorbisComment(['TITLE=Song', 'ENCODER=Lavf61', 'DATE=2024']), vorbisSetup()], { serial: 3, sequence: 1 }),
      oggPage([Buffer.alloc(300, 4)], { serial: 3, sequence: 2, granule: 66_150n, eos: true }),
    ])
    const { output, rewrite } = await prepared(file, 'audio/ogg')
    expect(output.length).toBe(file.length)
    expect(rewrite.removed).toEqual(expect.arrayContaining(['ENCODER', 'DATE']))
    expect(output.toString('latin1')).toMatch(/PADDING= +/)
    checkOggPages(output)
  })

  it('Ogg chaîné ou multiplexé : gardé tel quel', async () => {
    const second = [
      oggPage([opusHead()], { serial: 9, bos: true }),
      oggPage([opusTags(['TITLE=Two', 'ENCODER=x'])], { serial: 9, sequence: 1 }),
      oggPage([Buffer.alloc(100, 3)], { serial: 9, sequence: 2, granule: 48_312n, eos: true }),
    ]
    const chained = opusFile({ tags: opusTags(['TITLE=One', 'ENCODER=x']), extraPages: second })
    expect(await prepareAudio(bufferSource(chained), 'audio/ogg')).toEqual({ status: 'skipped', reason: 'chained Ogg' })
    const multiplexed = Buffer.concat([oggPage([opusHead()], { serial: 1, bos: true }), oggPage([vorbisId()], { serial: 2, bos: true }), oggPage([opusTags()], { serial: 1, sequence: 1 })])
    await expect(planOgg(bufferSource(multiplexed))).rejects.toThrow('multiplexed Ogg')
  })
})

// ─── WAV ─────────────────────────────────────────────────────────────────────

describe('préparation : WAV', () => {
  it('fmt, données et repères gardés ; LIST, bourrage et id3 retirés ; taille RIFF recalculée', async () => {
    const data = chunk('data', Buffer.alloc(441 * 4 * 10, 2))
    const file = wav([
      chunk('fmt ', pcmFormat()),
      chunk('LIST', Buffer.concat([text('INFO'), chunk('INAM', text('Song\0')), chunk('ISFT', text('Lavf\0'))])),
      chunk('JUNK', Buffer.alloc(28)),
      data,
      chunk('cue ', Buffer.concat([u32le(0)])),
      chunk('id3 ', id3([title, cover()])),
    ])
    const { rewrite, output, probe: after } = await prepared(file, 'audio/wav')
    expect(rewrite.removed).toEqual(expect.arrayContaining(['LIST', 'padding', 'id3']))
    expect(rewrite.cover?.data.length).toBe(64)
    expect(output.readUInt32LE(4)).toBe(output.length - 8)
    expect(output.includes(data)).toBe(true)
    expect(output.toString('latin1')).toContain('cue ')
    expect(after.metadata).toMatchObject({ hasTags: false, hasPicture: false })
    expect(after.duration).toBe((await probe(file, 'audio/wav')).duration)
  })

  it('WAV écrit en flux (taille de données nulle) : vraie taille écrite', async () => {
    const file = wav([chunk('fmt ', pcmFormat()), chunk('LIST', Buffer.concat([text('INFO'), chunk('ISFT', text('rec\0'))]))])
    const streamed = Buffer.concat([file, text('data'), u32le(0), Buffer.alloc(1764, 1)])
    streamed.writeUInt32LE(0, 4)
    const { output } = await prepared(streamed, 'audio/wav')
    const data = output.indexOf('data', 12, 'latin1')
    expect(output.readUInt32LE(data + 4)).toBe(1764)
  })
})

// ─── M4A ─────────────────────────────────────────────────────────────────────

describe('préparation : M4A', () => {
  const item = (type: string, kind: number, payload: Buffer) => box(type, box('data', u32(kind), u32(0), payload))

  it('éléments iTunes filtrés, covr rendue, index gardé en tête', async () => {
    const file = m4a({ extra: [itunes(item('©nam', 1, text('Song')), item('©too', 1, text('Lavf61')), item('©day', 1, text('2024')), item('covr', 14, COVER))] })
    const { rewrite, output, probe: after } = await prepared(file, 'audio/mp4')
    expect(rewrite.cover).toEqual({ type: null, data: COVER })
    expect(rewrite.removed.join(' ')).toContain('©too')
    expect(output.toString('latin1')).toContain('Song')
    expect(output.toString('latin1')).not.toContain('Lavf61')
    expect(output.length).toBeLessThan(file.length)
    expect(after.metadata).toMatchObject({ container: 'm4a', hasPicture: false })
  })

  it('MP4 fragmenté : gardé tel quel', async () => {
    const fragmented = m4a({ tracks: [aac()], extra: [box('mvex', fullBox('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0))), itunes(item('©too', 1, text('x')))] })
    const outcome = await prepareAudio(bufferSource(fragmented), 'audio/mp4')
    expect(outcome.status).toBe('skipped')
  })
})

// ─── WebM ────────────────────────────────────────────────────────────────────

describe('préparation : WebM', () => {
  const dateUtc = el(0x4461, Buffer.alloc(8, 1))
  const tags = el(0x1254C367, el(0x7373, el(0x67C8, strEl(0x45A3, 'ENCODER'), strEl(0x4487, 'Lavf61'))))
  const attachments = el(0x1941A469, el(0x61A7, strEl(0x466E, 'cover.png'), strEl(0x4660, 'image/png'), el(0x465C, COVER), uintEl(0x46AE, 7)))
  function taggedWebm(): Buffer {
    const header = el(0x1A45DFA3, uintEl(0x4286, 1), strEl(0x4282, 'webm'), uintEl(0x4287, 4), uintEl(0x4285, 2))
    const segment = Buffer.concat([el(0x1549A966, el(0x2AD7B1, u32(1_000_000)), floatEl(0x4489, 4200), dateUtc), el(0x1654AE6B, webmAudioTrack()), tags, attachments, el(0x1F43B675, uintEl(0xE7, 0))])
    return Buffer.concat([header, el(0x18538067, segment)])
  }

  it('Tags, Attachments et DateUTC remplacés par des Void de même taille, pochette rendue', async () => {
    const file = taggedWebm()
    const { rewrite, output, probe: after } = await prepared(file, 'audio/webm')
    expect(output.length).toBe(file.length)
    expect(rewrite.removed).toEqual(expect.arrayContaining(['Tags', 'Attachments', 'DateUTC']))
    expect(rewrite.cover).toEqual({ type: 3, data: COVER })
    expect(output.includes(tags)).toBe(false)
    expect(output.includes(COVER)).toBe(false)
    expect(output.includes(voidElement(tags.length))).toBe(true)
    expect(after.metadata).toMatchObject({ container: 'webm', audioCodec: 'opus', hasTags: false, hasPicture: false })
    expect(after.duration).toBe(4.2)
  })

  it('voidElement : taille sur un octet jusqu\'à 128 octets, sur huit au-delà', () => {
    expect([...voidElement(2)]).toEqual([0xEC, 0x80])
    expect(voidElement(128)[1]).toBe(0x80 | 126)
    const large = voidElement(300)
    expect([large[0], large[1]]).toEqual([0xEC, 0x01])
    expect(large.readUIntBE(3, 6)).toBe(291)
    expect(() => voidElement(1)).toThrow()
  })
})

// ─── Gestionnaire ────────────────────────────────────────────────────────────

describe('gestionnaire audio : prepare', () => {
  let directory = ''
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'surge-audio-prepare-'))
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  async function written(file: Buffer, name: string): Promise<string> {
    const path = join(directory, name)
    await writeFile(path, file)
    return path
  }

  it('fichier préparé : flux et taille, balises d\'origine signalées, pochette rendue', async () => {
    const file = Buffer.concat([id3([title, txxx, cover()]), frames(10)])
    const path = await written(file, 'a.mp3')
    const inspected = await audioHandler.inspect(path, 'audio/mpeg')
    const result = await audioHandler.prepare!(path, 'audio/mpeg', inspected)
    expect(result.file).not.toBeNull()
    const chunks: Buffer[] = []
    for await (const part of result.file!.open()) chunks.push(part as Buffer)
    expect(Buffer.concat(chunks).length).toBe(result.file!.size)
    expect(result.cover?.length).toBe(64)
    const metadata = audioMetadata(result.inspected.metadata)!
    expect(metadata).toMatchObject({ prepared: ['metadata'], metadataKept: false, hasTags: true, hasPicture: true })
  })

  it('rien à retirer : prepared vide ; Ogg chaîné : gardé tel quel, métadonnées signalées, sans journal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const clean = await written(frames(10), 'b.mp3')
    const plain = await audioHandler.prepare!(clean, 'audio/mpeg', await audioHandler.inspect(clean, 'audio/mpeg'))
    expect(plain.file).toBeNull()
    expect(audioMetadata(plain.inspected.metadata)).toMatchObject({ prepared: [], metadataKept: false })

    const second = [oggPage([opusHead()], { serial: 9, bos: true }), oggPage([opusTags()], { serial: 9, sequence: 1 }), oggPage([Buffer.alloc(100, 3)], { serial: 9, sequence: 2, granule: 48_312n, eos: true })]
    const chained = await written(opusFile({ tags: opusTags(['TITLE=One', 'ENCODER=x']), extraPages: second }), 'c.ogg')
    const kept = await audioHandler.prepare!(chained, 'audio/ogg', await audioHandler.inspect(chained, 'audio/ogg'))
    expect(kept.file).toBeNull()
    expect(audioMetadata(kept.inspected.metadata)).toMatchObject({ prepared: [], metadataKept: true })
    expect(warn).not.toHaveBeenCalled()
  })
})

// ─── Pochette → affiche ──────────────────────────────────────────────────────

describe('pochette reprise comme affiche (createMedia)', () => {
  let directory = ''
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'surge-audio-cover-'))
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  async function upload(file: Buffer): Promise<ReceivedUpload> {
    const path = join(directory, 'upload.mp3')
    await writeFile(path, file)
    return { path, filename: 'episode.mp3', size: file.length, checksum: 'f'.repeat(64), fields: {}, cleanup: async () => {} } as ReceivedUpload
  }

  function fakePrisma() {
    let row: Record<string, unknown> = {}
    const updateMany = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      row = { ...row, ...data }
      return { count: 1 }
    })
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      row = { ...data, id: 'cmaudio0001', version: 1, posterKey: null, deletedAt: null, jobs: undefined }
      return row
    })
    return { prisma: { media: { create, updateMany, findUnique: async () => row } }, updateMany, row: () => row }
  }

  it('image intégrée normalisée en JPEG, enregistrée sans nouvelle version, `poster` ajouté à prepared', async () => {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#cc2200' } }).png().toBuffer()
    const apic = id3Frame('APIC', Buffer.concat([u8(0), text('image/png\0'), u8(3), text('\0'), png]))
    const fake = fakePrisma()
    vi.stubGlobal('usePrisma', async () => fake.prisma)
    const media = await createMedia({ type: 'project', id: 'p1' }, await upload(Buffer.concat([id3([title, apic]), frames(10)])), {}, { userId: 'u1' }, { acceptedTypes: ['audio/mpeg'] })
    expect(media.posterKey).toMatch(/^variants\/cmaudio0001\/poster-/)
    expect(fake.updateMany).toHaveBeenCalledOnce()
    const call = fake.updateMany.mock.calls[0]![0] as unknown as { where: Record<string, unknown>, data: Record<string, unknown> }
    expect(call.where).toMatchObject({ id: 'cmaudio0001', version: 1, posterKey: null, deletedAt: null })
    expect(call.data).toMatchObject({ posterWidth: 40, posterHeight: 30, posterTime: null })
    expect(call.data.version).toBeUndefined()
    expect((call.data.metadata as { prepared: string[] }).prepared).toEqual(['metadata', 'poster'])
    const poster = stored.get(media.posterKey!)!
    expect([poster[0], poster[1]]).toEqual([0xFF, 0xD8])
    // Original stocké sans la pochette.
    const original = stored.get(media.storageKey)!
    expect(original.includes(png)).toBe(false)
  })

  it('pochette illisible : son accepté sans affiche, échec journalisé', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fake = fakePrisma()
    vi.stubGlobal('usePrisma', async () => fake.prisma)
    const media = await createMedia({ type: 'project', id: 'p1' }, await upload(Buffer.concat([id3([title, cover()]), frames(10)])), {}, { userId: 'u1' }, { acceptedTypes: ['audio/mpeg'] })
    expect(media.posterKey).toBeNull()
    expect(fake.updateMany).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Pochette du son'), expect.anything())
    expect([...stored.keys()].filter(key => key.includes('poster'))).toEqual([])
  })
})

// ─── Affiche, dérivés, pistes ────────────────────────────────────────────────

describe('affiche, dérivés et pistes de texte des sons', () => {
  const audio = { id: 'm1', kind: 'AUDIO', posterKey: null, deletedAt: null, version: 2 } as const

  it('genres à affiche ; dérivés d\'un son seulement avec une affiche', () => {
    expect(POSTER_KINDS).toEqual(['VIDEO', 'AUDIO'])
    expect(hasPosterImage('AUDIO')).toBe(true)
    expect(hasPosterImage('IMAGE')).toBe(false)
    expect(hasDerivedFiles({ kind: 'AUDIO', posterKey: null })).toBe(false)
    expect(hasDerivedFiles({ kind: 'AUDIO', posterKey: 'variants/m1/poster-x.jpg' })).toBe(true)
    // Dérivé demandé pour un son sans affiche : média relu (affiche arrivée entre-temps ?).
    expect(deliveryReloadNeeded({ kind: 'transform', version: 2 } as never, { ...audio, renditions: [], streams: [] } as never)).toBe(true)
    expect(deliveryReloadNeeded({ kind: 'transform', version: 2 } as never, { ...audio, posterKey: 'k', renditions: [], streams: [] } as never)).toBe(false)
  })

  it('affiche refusée pour une image (422), acceptée pour un son', async () => {
    await expect(setMediaPoster({ ...audio, kind: 'IMAGE' } as never, {} as never, null)).rejects.toMatchObject({ statusCode: 422, data: { code: 'KIND_MISMATCH' } })
    await expect(setMediaPoster({ ...audio, deletedAt: new Date() } as never, {} as never, null)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('types de piste : pas de DESCRIPTIONS pour un son (422 KIND_MISMATCH), rien pour une image', async () => {
    expect(textTrackKindsFor('VIDEO')).toEqual(TEXT_TRACK_KINDS)
    expect(textTrackKindsFor('AUDIO')).toEqual(AUDIO_TEXT_TRACK_KINDS)
    expect(textTrackKindsFor('AUDIO')).not.toContain('DESCRIPTIONS')
    expect(textTrackKindsFor('IMAGE')).toEqual([])
    const file = { data: Buffer.from('WEBVTT\n'), filename: 'a.vtt' }
    const input = { kind: 'DESCRIPTIONS', language: 'fr', label: 'Description', isDefault: false } as const
    await expect(addTextTrack(audio as never, file, input)).rejects.toMatchObject({ statusCode: 422, data: { code: 'KIND_MISMATCH' } })
    await expect(updateTextTrack(audio as never, 't1', { kind: 'DESCRIPTIONS' })).rejects.toMatchObject({ statusCode: 422, data: { code: 'KIND_MISMATCH' } })
    await expect(addTextTrack({ ...audio, kind: 'IMAGE' } as never, file, { ...input, kind: 'CAPTIONS' })).rejects.toMatchObject({ statusCode: 422 })
  })

  it('opérations de préparation d\'un son', () => {
    expect(AUDIO_PREPARATIONS).toEqual(['metadata', 'poster', 'faststart'])
  })
})
