import { AudioProbeError, probeAudioFile } from '../audio/probe'
import { mediaError } from '../errors'
import { MediaTypeChange, type MediaTypeHandler } from './types'

/**
 * Sons (.claude/architecture-audio.md, A1) : MP3, M4A, Ogg (Opus, Vorbis, FLAC), WebM, WAV et FLAC, servis tels
 * qu'envoyés. L'analyse ne lit que les en-têtes (aucun décodage, aucune dépendance) : comme pour la vidéo, elle
 * ne passe pas par la file des traitements d'images. Pas de transformation (`transform`) : les dérivés d'un son
 * viendront de sa pochette (A1-2).
 */
export const audioHandler: MediaTypeHandler = {
  kind: 'AUDIO',
  queued: false,

  async inspect(path, mimeType) {
    try {
      const probe = await probeAudioFile(path, mimeType)
      return { width: null, height: null, duration: probe.duration, metadata: { ...probe.metadata } }
    }
    catch (error) {
      if (!(error instanceof AudioProbeError)) throw error
      if (error.reason === 'retype') throw new MediaTypeChange(error.mimeType!, error.message)
      // Format reconnu mais pas accepté (AAC brut, MPEG couches I et II, Speex, son chiffré).
      if (error.reason === 'unsupported') throw mediaError(415, 'UNSUPPORTED_TYPE', { detail: error.message })
      throw mediaError(422, 'UNREADABLE_FILE', { detail: error.message })
    }
  },
}
