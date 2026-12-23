import { describe, expect, it } from 'vitest'
import {
  activeCueIndex,
  audioCoverSource,
  audioMessageKey,
  audioPlayable,
  audioSources,
  cueSpeaker,
  cueText,
  initialTranscriptTrack,
  transcriptCue,
  transcriptTracks,
} from '../src/ui/audio'
import { createTranslate } from '../src/ui/i18n'
import { ICONS } from '../src/ui/icons'
import { displaySettings, knownPresets, projectSettings } from '../src/ui/settings'
import { kindIcon, kindLabelKey, thumbnailBadge, thumbnailImageStyle } from '../src/ui/thumbnail'
import { derivedSourceSize } from '../src/urls/srcset'
import { audioMedia, imageMedia, project, videoMedia } from './fixtures'

/**
 * Sons (serveur 0.2.0, architecture-audio.md § 9 et 10) : sources, pochette, pistes de la transcription,
 * répliques et réplique en cours, vignette.
 */

/** Réplique simulée (VTTCue n'existe pas hors navigateur). */
function cue(startTime: number, endTime: number, text: string, html?: string): TextTrackCue {
  return { startTime, endTime, text, getCueAsHTML: () => ({ textContent: html ?? text }) } as unknown as TextTrackCue
}

describe('sources et pochette', () => {
  it('sources du serveur, sinon l\'original avec son type', () => {
    expect(audioSources(audioMedia)).toEqual(audioMedia.sources)
    expect(audioSources({ ...audioMedia, sources: [] })).toEqual([
      { url: audioMedia.url, type: 'audio/mpeg', width: null, height: null, bitrate: null, size: audioMedia.size, rendition: null },
    ])
  })

  it('format converti sans version AAC : rien à lire, message selon le traitement', () => {
    const processing = (status: 'pending' | 'processing' | 'ready' | 'failed') => ({ status, progress: null, error: null, updatedAt: '2026-12-23T10:00:00.000Z' })
    for (const status of ['pending', 'processing', 'failed'] as const) {
      expect(audioPlayable({ sources: [], processing: processing(status) })).toBe(false)
      // Original lisible en attendant sa version AAC (Ogg, WAV) : le lecteur reste.
      expect(audioPlayable({ sources: audioMedia.sources, processing: processing(status) })).toBe(true)
    }
    // Serveur sans `sources` ni traitement : l'original est tenté.
    expect(audioPlayable({ sources: [], processing: null })).toBe(true)
    expect(audioMessageKey({ processing: processing('pending') })).toBe('audio.noSource')
    expect(audioMessageKey({ processing: processing('processing') })).toBe('audio.noSource')
    expect(audioMessageKey({ processing: processing('failed') })).toBe('audio.unavailable')
    expect(audioMessageKey({ processing: null })).toBe('audio.unavailable')
  })

  it('pochette carrée recadrée par le serveur ; aucune sans pochette', () => {
    const display = displaySettings(projectSettings(project), knownPresets([]))
    const cover = audioCoverSource(audioMedia, 96, display)
    expect(cover?.src).toContain('/m/cmaudio0001/v1/')
    expect(cover?.src).toMatch(/w_96,h_96/)
    expect(cover?.srcset).toContain('2x')
    expect(audioCoverSource({ ...audioMedia, poster: null, urlTemplate: null }, 96, display)).toBeNull()
  })

  it('dérivés et vignette tirés de la pochette (dimensions, point d\'intérêt)', () => {
    expect(derivedSourceSize(audioMedia)).toEqual({ width: 600, height: 600 })
    expect(derivedSourceSize({ ...audioMedia, poster: null })).toBeNull()
    expect(derivedSourceSize(imageMedia)).toEqual({ width: 3000, height: 2000 })
    expect(thumbnailImageStyle({ ...audioMedia, focalPoint: { x: 0.5, y: 0.2 } }).objectPosition).toBeTruthy()
  })
})

describe('vignette', () => {
  it('icône, nom du genre et pastille d\'un son', () => {
    expect(kindIcon('audio')).toBe('audio-lines')
    expect(ICONS['audio-lines'].length).toBeGreaterThan(0)
    expect(kindIcon('document' as never)).toBe('file')
    expect(createTranslate('fr')(kindLabelKey('audio'))).toBe('Audio')
    expect(createTranslate('en')(kindLabelKey('document' as never))).toBe('File')
    expect([thumbnailBadge('video'), thumbnailBadge('audio'), thumbnailBadge('image')]).toEqual(['play', 'audio-lines', null])
  })
})

describe('transcription', () => {
  it('pistes proposées : transcriptions et traductions, sans chapitres ni descriptions', () => {
    expect(transcriptTracks(audioMedia.textTracks).map(track => track.id)).toEqual(['cmtrack0002', 'cmtrack0003'])
    expect(transcriptTracks(videoMedia.textTracks.map(track => ({ ...track, kind: 'descriptions' as const })))).toEqual([])
  })

  it('piste montrée d\'abord : transcription par défaut, piste par défaut, transcription, première', () => {
    const [captions, subtitles, chapters] = audioMedia.textTracks as [typeof audioMedia.textTracks[0], typeof audioMedia.textTracks[0], typeof audioMedia.textTracks[0]]
    expect(initialTranscriptTrack(audioMedia.textTracks)?.id).toBe(captions.id)
    const subtitlesDefault = { ...subtitles, default: true }
    expect(initialTranscriptTrack([{ ...captions, default: false }, subtitlesDefault])?.id).toBe(subtitles.id)
    expect(initialTranscriptTrack([{ ...subtitles }, { ...captions, default: false }])?.id).toBe(captions.id)
    expect(initialTranscriptTrack([subtitles])?.id).toBe(subtitles.id)
    expect(initialTranscriptTrack([chapters])).toBeNull()
  })

  it('répliques : intervenant de la balise <v>, texte sans balises ni espaces superflus', () => {
    expect(cueSpeaker('<v Marie Curie>Bonjour')).toBe('Marie Curie')
    expect(cueSpeaker('<v.loud Paul>Salut <b>à tous</b>')).toBe('Paul')
    expect(cueSpeaker('Sans voix')).toBeNull()
    expect(cueSpeaker('<video>x <v Anne>y')).toBe('Anne')
    expect(cueSpeaker('<v>x')).toBeNull()
    expect(cueSpeaker('<v Anne')).toBeNull()
    // Entrées hostiles (CodeQL js/polynomial-redos) : lecture linéaire, réponse immédiate.
    const started = performance.now()
    expect(cueSpeaker('<v.'.repeat(50_000))).toBeNull()
    expect(cueSpeaker(`<v${' '.repeat(100_000)}`)).toBeNull()
    expect(cueText({ startTime: 0, endTime: 1, text: '<'.repeat(100_000) } as unknown as TextTrackCue)).toBe('')
    expect(performance.now() - started).toBeLessThan(500)
    expect(cueText({ startTime: 0, endTime: 1, text: 'a <scr<script>ipt>b' } as unknown as TextTrackCue)).toBe('a ipt>b')
    expect(cueText({ startTime: 0, endTime: 1, text: 'texte <b' } as unknown as TextTrackCue)).toBe('texte')
    expect(cueText(cue(0, 1, '<v Marie>Bonjour\n  à <i>tous</i>', 'Bonjour\n  à tous'))).toBe('Bonjour à tous')
    // Sans getCueAsHTML : balises retirées du texte brut.
    expect(cueText({ startTime: 0, endTime: 1, text: '<v Marie>Bonjour <b>à tous</b>' } as unknown as TextTrackCue)).toBe('Bonjour à tous')
    expect(transcriptCue(cue(12.5, 15, '<v Marie>Bonjour', 'Bonjour'))).toEqual({ start: 12.5, speaker: 'Marie', text: 'Bonjour' })
  })

  it('réplique en cours : la dernière commencée parmi les actives (limite exacte, chevauchement) ; -1 sans réplique', () => {
    const cues = [cue(0, 9, 'a'), cue(9, 12, 'b'), cue(10, 20, 'c')]
    expect(activeCueIndex(cues, [cues[0]!, cues[1]!])).toBe(1)
    expect(activeCueIndex(cues, [cues[2]!, cues[1]!])).toBe(2)
    expect(activeCueIndex(cues, [])).toBe(-1)
    expect(activeCueIndex(null, null)).toBe(-1)
  })

  it('textes fr / en des composants', () => {
    for (const locale of ['fr', 'en']) {
      const t = createTranslate(locale)
      for (const key of ['audio.unsupported', 'audio.unavailable', 'audio.download', 'audio.transcript.title', 'audio.transcript.kinds.captions', 'audio.transcript.kinds.subtitles', 'upload.help.audio', 'thumbnail.kinds.audio']) {
        expect(t(key), `${locale} ${key}`).not.toBe(key)
      }
    }
    expect(createTranslate('fr')('audio.transcript.seek', { time: '3 secondes' })).toBe('Écouter à partir de 3 secondes :')
  })
})
