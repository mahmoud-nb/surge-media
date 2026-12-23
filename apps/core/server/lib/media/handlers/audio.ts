import { audioMetadata } from '#shared/utils/audio'
import { type AudioPreparationOptions, parseAudioPreparation, prepareAudio } from '../audio/prepare'
import { convertedAudioContainerFor, convertedAudioMetadata, inspectConvertedAudio } from '../audio/converted'
import { AudioProbeError, probeAudioFile } from '../audio/probe'
import { mediaError } from '../errors'
import { preparedStream } from '../video/prepare'
import { withFileSource } from '../video/source'
import { MediaTypeChange, type MediaTypeHandler } from './types'
import { log } from '../../log'

/**
 * Sons (.claude/architecture-audio.md, A1) : MP3, M4A, Ogg (Opus, Vorbis, FLAC), WebM, WAV et FLAC, sans
 * réencodage. L'analyse ne lit que les en-têtes (aucun décodage, aucune dépendance) : comme pour la vidéo, elle
 * ne passe pas par la file des traitements d'images. Pas de transformation (`transform`) : les dérivés d'un son
 * viennent de sa pochette, image d'affiche du média.
 *
 * A1-2 : le son est **préparé** avant d'être stocké (audio/prepare.ts) : métadonnées descriptives retirées par
 * liste de conservation, pochette intégrée retirée du fichier et rendue au métier, qui en fait l'image d'affiche.
 * Au moindre doute, le fichier est gardé tel qu'envoyé (`metadataKept`).
 *
 * A2 (.claude/architecture-audio-a2.md) : les formats convertis (AIFF, WMA…), acceptés seulement quand le traitement
 * est actif, sont stockés tels qu'envoyés et analysés par ffprobe dans la tâche. Ici, seuls les refus certains
 * sont vérifiés : AAC brut sans suite de trames (422), WMA protégé par DRM (415).
 */

let preparation: AudioPreparationOptions | undefined

/** Préparation activée (NUXT_MEDIA_AUDIO_PREPARE), lue une fois. */
export function useAudioPreparation(): AudioPreparationOptions {
  preparation ??= parseAudioPreparation(useRuntimeConfig().media.audioPrepare, log.warn)
  return preparation
}

/** Raisons de garder un fichier tel quel qui ne méritent pas d'être signalées au journal. */
const EXPECTED_SKIPS = new Set(['chained Ogg', 'multiplexed Ogg', 'fragmented file', 'metadata larger than 32 MiB'])

export const audioHandler: MediaTypeHandler = {
  kind: 'AUDIO',
  queued: false,

  async inspect(path, mimeType) {
    try {
      const converted = convertedAudioContainerFor(mimeType)
      if (converted) {
        await withFileSource(path, source => inspectConvertedAudio(source, converted))
        return { width: null, height: null, duration: null, metadata: { ...convertedAudioMetadata(converted) } }
      }
      const probe = await probeAudioFile(path, mimeType)
      return { width: null, height: null, duration: probe.duration, metadata: { ...probe.metadata } }
    }
    catch (error) {
      if (!(error instanceof AudioProbeError)) throw error
      if (error.reason === 'retype') throw new MediaTypeChange(error.mimeType!, error.message)
      // Format reconnu mais pas accepté (MPEG couches I et II, Speex, son chiffré).
      if (error.reason === 'unsupported') throw mediaError(415, 'UNSUPPORTED_TYPE', { detail: error.message })
      throw mediaError(422, 'UNREADABLE_FILE', { detail: error.message })
    }
  },

  async prepare(path, mimeType, inspected) {
    // Conteneur converti : jamais proposé à `<audio>`, rien à préparer (`prepared: []` dès l'analyse).
    if (convertedAudioContainerFor(mimeType)) return { inspected, file: null }
    // Préparation désactivée : `prepared` reste null (fichier jamais examiné).
    if (!useAudioPreparation().metadata) return { inspected, file: null }
    const original = audioMetadata(inspected.metadata)
    const outcome = await withFileSource(path, source => prepareAudio(source, mimeType))
    if (outcome.status === 'prepared') {
      const { rewrite, probe } = outcome
      return {
        inspected: {
          width: null,
          height: null,
          duration: probe.duration,
          // Balises et pochette : celles du fichier envoyé (voir AudioMetadata).
          metadata: { ...probe.metadata, hasTags: original?.hasTags ?? false, hasPicture: original?.hasPicture ?? false, prepared: rewrite.operations, metadataKept: false },
        },
        file: { size: rewrite.size, open: () => preparedStream(path, rewrite) },
        cover: rewrite.cover?.data ?? null,
      }
    }
    if (outcome.status === 'skipped' && !EXPECTED_SKIPS.has(outcome.reason)) {
      log.warn('media.audio.kept', { reason: outcome.reason })
    }
    const kept = outcome.status === 'skipped' && Boolean(original?.hasTags || original?.hasPicture)
    return { inspected: { ...inspected, metadata: { ...inspected.metadata, prepared: [], metadataKept: kept } }, file: null }
  },
}
