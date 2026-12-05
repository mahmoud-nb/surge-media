import { describe, expect, it } from 'vitest'
import { isReservedPresetName, TRANSFORM_FORMATS } from '../shared/utils/transforms'
import { currentTargetPath, deliveryReloadNeeded, holdApplies, type DeliveryAccess } from '../server/lib/media/delivery'
import { deliveryVariant, parseDeliveryPath, type DeliveryTarget } from '../server/lib/media/delivery-path'
import { checkSignature, buildSignatureQuery, computeSignature, keyId } from '../server/lib/media/signing'
import {
  buildStreamToken,
  checkStreamToken,
  type DeliveryStream,
  findHlsStream,
  hlsMasterPlaylist,
  masterEtag,
  masterOrder,
  masterSubtitles,
  streamBase,
  streamCacheControl,
  streamDeliverable,
  streamTokenExpiry,
  subtitlePlaylist,
} from '../server/lib/media/streaming'
import { streamMasterPath } from '../server/lib/media/urls'
import type { StreamVariant } from '../server/lib/video-processing/hls'

/**
 * Diffusion du streaming adaptatif (phase D4-2, .claude/architecture-streaming.md § 8 et § 9) : chemins /m/,
 * jetons dans le chemin, échéance prolongée, liste principale générée, fichiers du paquet, cache, relecture,
 * retenue de la diffusion.
 */

const options = { maxDimension: 4096, formats: TRANSFORM_FORMATS }
const id = 'cmmedia0001'
const pkg = 'cmstream0001'
const SECRET = 'secret-de-test-des-medias-0123456789'
const PREVIOUS = 'ancien-secret-de-test-0123456789abcd'
const NOW = 1_800_000_000

function target(path: string): DeliveryTarget {
  const parsed = parseDeliveryPath(path, options)
  if (parsed?.type !== 'target') throw new Error(`cible attendue : ${path}`)
  return parsed.target
}

function variant(name: string, fields: Partial<StreamVariant> = {}): StreamVariant {
  const side = Number.parseInt(name, 10)
  const video = name !== 'audio'
  return {
    name,
    type: video ? 'video' : 'audio',
    width: video ? Math.round(side * 16 / 9 / 2) * 2 : null,
    height: video ? side : null,
    frameRate: video ? 30 : null,
    codecs: video ? 'avc1.640028' : 'mp4a.40.2',
    bandwidth: video ? side * 4000 : 120_000,
    averageBandwidth: video ? side * 3500 : 96_000,
    segments: 10,
    size: video ? side * 20_000 : 500_000,
    checksum: `${name}`.padEnd(64, 'c'),
    fileKey: `variants/${id}/hls-Qx7/${name}.mp4`,
    playlistKey: `variants/${id}/hls-Qx7/${name}.m3u8`,
    playlistSize: 760,
    ...fields,
  }
}

const stream: DeliveryStream = {
  id: pkg,
  duration: 40,
  variants: ['1080p', '720p', '480p', '360p', 'audio'].map(name => variant(name)),
}

describe('chemins /m/ du streaming', () => {
  it('liste principale sous la version : un seul nom de fichier ; « hls » réservé aux préréglages', () => {
    expect(parseDeliveryPath(`${id}/v3/hls/master.m3u8`, options)).toEqual({
      type: 'target',
      target: { id, version: 3, filename: 'master.m3u8', kind: 'stream-master' },
    })
    for (const file of ['index.m3u8', 'MASTER.M3U8', 'master.m3u8.m3u8', 'master', '720p.m3u8', 'master.jpg']) {
      expect(parseDeliveryPath(`${id}/v3/hls/${file}`, options), file).toBeNull()
    }
    expect(isReservedPresetName('hls')).toBe(true)
    expect(deliveryVariant(target(`${id}/v3/hls/master.m3u8`))).toBe('original')
    expect(streamMasterPath({ id, version: 3 })).toBe(`/m/${id}/v3/hls/master.m3u8`)
  })

  it('fichiers du paquet hors version, avec ou sans jeton ; tout le reste refusé dès l\'analyse', () => {
    expect(parseDeliveryPath(`${id}/hls/${pkg}/720p.m3u8`, options)).toEqual({
      type: 'stream',
      target: { id, streamId: pkg, token: null, name: '720p', extension: 'm3u8' },
    })
    const token = buildStreamToken(SECRET, id, pkg, 'file', NOW + 3600)
    expect(parseDeliveryPath(`${id}/hls/${pkg}/${token}/audio.mp4`, options)).toEqual({
      type: 'stream',
      target: { id, streamId: pkg, token, name: 'audio', extension: 'mp4' },
    })
    const refused = [
      `${id}/hls/${pkg}/720p.ts`, `${id}/hls/${pkg}/720p.MP4`, `${id}/hls/${pkg}/720.mp4`, `${id}/hls/${pkg}/video.mp4`,
      `${id}/hls/${pkg}/master.m3u8`, `${id}/hls/${pkg}/../720p.mp4`, `${id}/hls/${pkg}`, `${id}/hls/x/720p.mp4`,
      `${id}/hls/${pkg}/s.1.abc.def/720p.mp4`, `${id}/hls/${pkg}/${token}/extra/720p.mp4`, `bad!/hls/${pkg}/720p.mp4`,
      `${id}/hls/${pkg}/${token.replace(/^s/, 'x')}/720p.mp4`,
    ]
    for (const path of refused) expect(parseDeliveryPath(path, options), path).toBeNull()
  })

  it('un lien signé du fichier ouvre la liste principale (droit `file`), jamais un droit « derived »', () => {
    const query = Object.fromEntries(new URLSearchParams(buildSignatureQuery(SECRET, { id, version: 3 }, { variant: 'original' }, NOW + 600)))
    const master = { mediaId: id, version: 3, variant: deliveryVariant(target(`${id}/v3/hls/master.m3u8`)) }
    expect(checkSignature([SECRET], master, query, NOW)).toMatchObject({ status: 'valid', scope: null })
    const derived = Object.fromEntries(new URLSearchParams(buildSignatureQuery(SECRET, { id, version: 3 }, { scope: 'derived' }, NOW + 600)))
    expect(checkSignature([SECRET], master, derived, NOW).status).toBe('invalid')
  })
})

describe('jetons du streaming', () => {
  it('valable pour ce média, ce paquet, ce droit, jusqu\'à son échéance', () => {
    const token = buildStreamToken(SECRET, id, pkg, 'file', NOW + 3600)
    const kid = keyId(SECRET).replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
    expect(token).toMatch(new RegExp(`^s\\.${NOW + 3600}\\.${kid}\\.[\\w-]{43}$`))
    expect(checkStreamToken([SECRET], id, pkg, token, NOW)).toEqual({ status: 'valid', scope: 'file', expires: NOW + 3600 })
    expect(checkStreamToken([SECRET], id, pkg, token, NOW + 3600)).toEqual({ status: 'expired' })
    expect(checkStreamToken([SECRET], 'cmautre0001', pkg, token, NOW).status).toBe('invalid')
    expect(checkStreamToken([SECRET], id, 'cmautrepaquet', token, NOW).status).toBe('invalid')
    // Droit élevé sans le secret : la lettre change, la signature ne suit pas.
    expect(checkStreamToken([SECRET], id, pkg, `a${token.slice(1)}`, NOW).status).toBe('invalid')
    // Échéance prolongée à la main : signature fausse.
    expect(checkStreamToken([SECRET], id, pkg, token.replace(String(NOW + 3600), String(NOW + 99_999)), NOW).status).toBe('invalid')
    expect(checkStreamToken([SECRET], id, pkg, 'n\'importe quoi', NOW).status).toBe('invalid')
  })

  it('droit « admin » ; rotation du secret (ancien secret accepté, secret inconnu refusé)', () => {
    const admin = buildStreamToken(SECRET, id, pkg, 'admin', NOW + 60)
    expect(admin.startsWith('a.')).toBe(true)
    expect(checkStreamToken([SECRET], id, pkg, admin, NOW)).toEqual({ status: 'valid', scope: 'admin', expires: NOW + 60 })
    const old = buildStreamToken(PREVIOUS, id, pkg, 'file', NOW + 60)
    expect(checkStreamToken([SECRET, PREVIOUS], id, pkg, old, NOW).status).toBe('valid')
    expect(checkStreamToken([SECRET], id, pkg, old, NOW).status).toBe('invalid')
  })

  it('aucune signature de lien ne vaut comme jeton (message distinct : « hls » à la place de la version)', () => {
    const expires = NOW + 600
    const linkSignature = computeSignature(SECRET, id, 0, 'file', expires)
    const forged = `s.${expires}.${keyId(SECRET)}.${linkSignature}`
    expect(checkStreamToken([SECRET], id, pkg, forged, NOW).status).toBe('invalid')
  })

  it('échéance : celle du lien, prolongée pour couvrir la lecture (durée + 15 min, 24 h au plus), par tranches de 15 min', () => {
    // Lien long : gardé tel quel.
    expect(streamTokenExpiry(NOW, 40, NOW + 7 * 86_400)).toBe(NOW + 7 * 86_400)
    // Lien d'une heure, film de deux heures : prolongé jusqu'à la fin de la lecture (+ 15 min), aligné.
    const film = streamTokenExpiry(NOW, 7200, NOW + 3600)
    expect(film).toBeGreaterThanOrEqual(NOW + 7200 + 900)
    expect(film).toBeLessThan(NOW + 7200 + 900 + 900)
    expect(film % 900).toBe(0)
    // Prolongation plafonnée à 24 h (vidéo de 30 h), identifiant d'API (sans lien), durée inconnue.
    expect(streamTokenExpiry(NOW, 30 * 3600, null)).toBeLessThan(NOW + 86_400 + 900)
    expect(streamTokenExpiry(NOW, 30 * 3600, null)).toBeGreaterThanOrEqual(NOW + 86_400)
    expect(streamTokenExpiry(NOW, 0, null)).toBeGreaterThanOrEqual(NOW + 900)
    expect(streamTokenExpiry(NOW, Number.NaN, NOW + 10)).toBeGreaterThanOrEqual(NOW + 900)
  })
})

describe('liste principale', () => {
  it('ordre : la plus proche de 720p d\'abord, puis de la plus haute à la plus basse', () => {
    expect(masterOrder(stream.variants.filter(v => v.type === 'video')).map(v => v.name)).toEqual(['720p', '1080p', '480p', '360p'])
    expect(masterOrder([variant('480p'), variant('1000p'), variant('360p')]).map(v => v.name)).toEqual(['480p', '1000p', '360p'])
    expect(masterOrder([])).toEqual([])
  })

  it('son en groupe, débits vidéo + son, adresses relatives (avec le jeton du chemin)', () => {
    const token = buildStreamToken(SECRET, id, pkg, 'file', NOW + 3600)
    const base = streamBase(pkg, token)
    expect(base).toBe(`../../hls/${pkg}/${token}/`)
    expect(streamBase(pkg, null)).toBe(`../../hls/${pkg}/`)
    expect(hlsMasterPlaylist({ ...stream, variants: [variant('720p'), variant('360p'), variant('audio')] }, streamBase(pkg, null))).toBe([
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-INDEPENDENT-SEGMENTS',
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="../../hls/${pkg}/audio.m3u8"`,
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000,AVERAGE-BANDWIDTH=2616000,RESOLUTION=1280x720,FRAME-RATE=30.000,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"',
      `../../hls/${pkg}/720p.m3u8`,
      '#EXT-X-STREAM-INF:BANDWIDTH=1560000,AVERAGE-BANDWIDTH=1356000,RESOLUTION=640x360,FRAME-RATE=30.000,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"',
      `../../hls/${pkg}/360p.m3u8`,
      '',
    ].join('\n'))
    // Les adresses relatives se résolvent sous /m/<id>/hls/<paquet>/<jeton>/.
    expect(new URL(`${base}720p.m3u8`, `https://media.exemple.fr/m/${id}/v3/hls/master.m3u8`).pathname).toBe(`/m/${id}/hls/${pkg}/${token}/720p.m3u8`)
  })

  it('sans son ni cadence connue : ni groupe, ni FRAME-RATE ; ETag qui suit le contenu', () => {
    const silent = hlsMasterPlaylist({ ...stream, variants: [variant('480p', { frameRate: null })] }, streamBase(pkg, null))
    expect(silent).not.toContain('EXT-X-MEDIA')
    expect(silent).toContain('#EXT-X-STREAM-INF:BANDWIDTH=1920000,AVERAGE-BANDWIDTH=1680000,RESOLUTION=854x480,CODECS="avc1.640028"\n')
    expect(masterEtag(silent)).toBe(masterEtag(silent))
    expect(masterEtag(silent)).not.toBe(masterEtag(`${silent}#`))
  })
})

describe('fichiers du paquet et cache', () => {
  it('fichier d\'un paquet : clé, type MIME fixé, taille, ETag ; nom inconnu → null', () => {
    expect(streamDeliverable(stream, '720p', 'mp4')).toEqual({ key: `variants/${id}/hls-Qx7/720p.mp4`, mimeType: 'video/mp4', size: 14_400_000, etag: '720p'.padEnd(32, 'c') })
    expect(streamDeliverable(stream, 'audio', 'mp4')).toMatchObject({ mimeType: 'audio/mp4', size: 500_000 })
    expect(streamDeliverable(stream, '720p', 'm3u8')).toEqual({ key: `variants/${id}/hls-Qx7/720p.m3u8`, mimeType: 'application/vnd.apple.mpegurl', size: 760, etag: `${pkg}-720p-m3u8` })
    expect(streamDeliverable({ ...stream, variants: [variant('720p', { playlistSize: null })] }, '720p', 'm3u8')?.size).toBeNull()
    expect(streamDeliverable(stream, '240p', 'mp4')).toBeNull()
  })

  it('paquet HLS d\'un média en cache, par identifiant au besoin', () => {
    const row = { id: pkg, protocol: 'hls', duration: 40, variants: stream.variants }
    expect(findHlsStream({ streams: [row] })).toMatchObject({ id: pkg, duration: 40 })
    expect(findHlsStream({ streams: [row] }, pkg)?.variants).toHaveLength(5)
    expect(findHlsStream({ streams: [row] }, 'cmautrepaquet')).toBeNull()
    expect(findHlsStream({ streams: [{ ...row, protocol: 'dash' }] })).toBeNull()
  })

  it('cache : liste principale publique 60 s, fichiers publics immuables, privé borné par l\'échéance', () => {
    expect(streamCacheControl('master', { mode: 'public' }, NOW)).toBe('public, max-age=60')
    expect(streamCacheControl('file', { mode: 'public' }, NOW)).toBe('public, max-age=31536000, immutable')
    expect(streamCacheControl('master', { mode: 'signed', expires: NOW + 3600 }, NOW)).toBe('private, max-age=60')
    expect(streamCacheControl('file', { mode: 'signed', expires: NOW + 7200 }, NOW)).toBe('private, max-age=3600')
    expect(streamCacheControl('file', { mode: 'signed', expires: NOW + 30 }, NOW)).toBe('private, max-age=30')
    expect(streamCacheControl('file', { mode: 'signed', expires: NOW - 5 }, NOW)).toBe('private, max-age=0')
    expect(streamCacheControl('file', { mode: 'credential' }, NOW)).toBe('private, no-cache')
  })
})

describe('liste principale : relecture, redirection, retenue', () => {
  const media = { id, version: 4, kind: 'VIDEO', mimeType: 'video/mp4', originalName: 'film.mp4', title: null, posterKey: 'p', renditions: [] }
  const master = (version: number) => target(`${id}/v${version}/hls/master.m3u8`)

  it('paquet inconnu du cache → relecture ; ancienne version → liste principale de la version courante', () => {
    expect(deliveryReloadNeeded(master(4), media)).toBe(true)
    expect(deliveryReloadNeeded(master(4), { ...media, streams: [{ protocol: 'hls' }] })).toBe(false)
    expect(deliveryReloadNeeded(master(3), media)).toBe(false)
    expect(currentTargetPath(media, master(3))).toBe(`/m/${id}/v4/hls/master.m3u8`)
  })

  it('retenue de la diffusion (piste GPS en attente de retrait) : aussi pour le streaming, sauf lien « admin »', () => {
    const held = { kind: 'VIDEO', processingState: 'PENDING' as const, metadata: { dataTracks: ['gpmd'] } }
    const signed: DeliveryAccess = { mode: 'signed', expires: NOW + 60, scope: null }
    const admin: DeliveryAccess = { mode: 'signed', expires: NOW + 60, scope: 'admin' }
    expect(holdApplies(master(4), held, signed, 'embedded')).toBe(true)
    expect(holdApplies(master(4), held, admin, 'embedded')).toBe(false)
    expect(holdApplies(master(4), held, signed, 'off')).toBe(false)
  })
})

describe('sous-titres dans la liste principale (DD47)', () => {
  const tracks = [
    { id: 'cmtrackfr001', kind: 'SUBTITLES', language: 'fr', label: 'Français', isDefault: true },
    { id: 'cmtrackch001', kind: 'CHAPTERS', language: 'fr', label: 'Chapitres', isDefault: false },
    { id: 'cmtracken001', kind: 'CAPTIONS', language: 'en', label: 'English "SDH"\nline', isDefault: false },
    { id: 'cmtrackds001', kind: 'DESCRIPTIONS', language: 'en', label: 'Audio description', isDefault: false },
  ]

  it('chemins : liste et fichier WebVTT d\'une piste, sous le paquet, avec ou sans jeton', () => {
    expect(parseDeliveryPath(`${id}/hls/${pkg}/subs-cmtrackfr001.m3u8`, options)).toEqual({
      type: 'stream',
      target: { id, streamId: pkg, token: null, name: 'subs-cmtrackfr001', extension: 'm3u8' },
    })
    const token = buildStreamToken(SECRET, id, pkg, 'file', NOW + 60)
    expect(parseDeliveryPath(`${id}/hls/${pkg}/${token}/subs-cmtrackfr001.vtt`, options)).toMatchObject({ type: 'stream', target: { token, extension: 'vtt' } })
    for (const file of ['subs-cmtrackfr001.mp4', 'subs-x.vtt', 'subs-CMTRACK0001.vtt', 'subs-cmtrackfr001.srt', '720p.vtt', 'audio.vtt']) {
      expect(parseDeliveryPath(`${id}/hls/${pkg}/${file}`, options), file).toBeNull()
    }
    expect(streamDeliverable(stream, 'subs-cmtrackfr001', 'vtt')).toBeNull()
  })

  it('pistes déclarées : sous-titres et sous-titres SME seulement, dans leur ordre', () => {
    expect(masterSubtitles(tracks).map(track => track.id)).toEqual(['cmtrackfr001', 'cmtracken001'])
  })

  it('groupe « subs » : langue, nom sans guillemet ni saut de ligne, défaut, caractéristiques SME', () => {
    const master = hlsMasterPlaylist({ ...stream, variants: [variant('720p'), variant('audio')] }, streamBase(pkg, null), masterSubtitles(tracks))
    expect(master).toContain(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Français",LANGUAGE="fr",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,URI="../../hls/${pkg}/subs-cmtrackfr001.m3u8"\n`)
    expect(master).toContain('NAME="English \'SDH\'\'line",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,FORCED=NO,CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog,public.accessibility.describes-music-and-sound",URI=')
    expect(master).toMatch(/#EXT-X-STREAM-INF:[^\n]*AUDIO="aud",SUBTITLES="subs"\n/)
    expect(hlsMasterPlaylist(stream, streamBase(pkg, null), [])).not.toContain('SUBTITLES')
  })

  it('liste d\'une piste : un segment sur toute la durée de la vidéo, adresse relative', () => {
    expect(subtitlePlaylist('cmtrackfr001', 40.25)).toBe([
      '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:41', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXTINF:40.250,', 'subs-cmtrackfr001.vtt', '#EXT-X-ENDLIST', '',
    ].join('\n'))
    expect(subtitlePlaylist('cmtrackfr001', 0)).toContain('#EXT-X-TARGETDURATION:1\n')
  })
})
