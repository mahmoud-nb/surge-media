import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { AUDIO_CONTAINER_BY_MIME, audioMetadata } from '#shared/utils/audio'
import { AUDIO_MAX_DURATION, type JobStep, truncateText } from '#shared/utils/video-processing'
import type { Media } from '../../generated/prisma/client'
import { AudioProbeError, type AudioProbe, probeAudioFile } from '../media/audio/probe'
import { applyAudioProbeResult, completeProcessingJob, saveRendition, setServerPoster } from '../media/service'
import { log } from '../log'
import { type Span, withSpan } from '../tracing'
import { audioCoverArgs, audioRenditionArgs, MAX_OUTPUT_SIZE } from './args'
import { type AudioJobPlan, planAudioJob } from './audio-plan'
import { runAudioFfprobe } from './ffprobe'
import { addWarning, durationTolerance, fail, ffmpeg, type JobContext, sourceFile } from './job-tools'
import { type JobLease, JobLost } from './jobs'
import { encodeTimeoutMs, POSTER_TIMEOUT_MS, VideoToolError } from './run'

/**
 * Tâche d'un son (.claude/architecture-audio-a2.md § 7), prise dans la même file que les vidéos : `probe` (ffprobe :
 * durée, codec, fréquence et canaux d'un format converti), `audio` (rendu AAC, vérifié par le lecteur d'A1 avant
 * d'être enregistré), `poster` (pochette d'un format converti). Contrôle du fichier, bail, avancement, reprises et
 * suite d'un échec : ceux des vidéos (pipeline.ts).
 */

/** Vérifie le rendu avec le lecteur d'A1 : présent, lisible partout, bons canaux, durée attendue, aucune balise. */
async function verifyRendition(path: string, plan: AudioJobPlan): Promise<AudioProbe> {
  const info = await stat(path).catch(() => null)
  if (!info || info.size === 0) throw fail('CONVERSION_FAILED', 'Aucune sortie écrite.')
  if (info.size > MAX_OUTPUT_SIZE) throw fail('CONVERSION_FAILED', 'Sortie trop volumineuse (2 Gio au plus).')
  let output: AudioProbe
  try {
    output = await probeAudioFile(path, 'audio/mp4')
  }
  catch (error) {
    if (error instanceof AudioProbeError) throw fail('CONVERSION_FAILED', truncateText(`Sortie illisible : ${error.message}`))
    throw error
  }
  const { metadata, duration } = output
  if (metadata.audioCodec !== 'mp4a' || metadata.playback !== 'broad') throw fail('CONVERSION_FAILED', `Codec de sortie inattendu (${metadata.codecs ?? metadata.audioCodec ?? '?'}).`)
  // Copie : canaux de la source, déjà contrôlés par le plan (un HE-AAC v2 annonce un canal et en restitue deux).
  if (!plan.copy && metadata.channels !== plan.channels) throw fail('CONVERSION_FAILED', `Nombre de canaux inattendu (${metadata.channels ?? '?'}).`)
  if (metadata.hasTags || metadata.hasPicture) throw fail('CONVERSION_FAILED', 'Métadonnées encore présentes dans la sortie.')
  if (duration === null) throw fail('CONVERSION_FAILED', 'Durée de la sortie inconnue.')
  if (plan.duration !== null && Math.abs(duration - plan.duration) > durationTolerance(plan.duration, plan.estimated)) {
    throw fail('CONVERSION_FAILED', `Durée de sortie inattendue (${duration} s au lieu de ${plan.duration} s).`)
  }
  return output
}

/** Étapes de la tâche d'un son, du fichier source à l'état final ; `media` : déjà contrôlé par l'appelant. */
export async function processAudioJob(lease: JobLease, found: Media, context: JobContext, job?: Span): Promise<void> {
  const { settings, dir, signal, progress } = context
  let media = found
  const container = AUDIO_CONTAINER_BY_MIME[media.mimeType]
  if (!container) throw fail('UNREADABLE', `Type de fichier non traité (${media.mimeType}).`)

  progress.step('probe')
  const source = await sourceFile(lease, dir, signal)
  const probe = await withSpan('audio.probe', {}, () => runAudioFfprobe(settings, container, source, signal))
  media = await applyAudioProbeResult(media, lease, probe)
  job?.set({ 'surgemedia.audio.duration': probe.duration ?? undefined, 'surgemedia.audio.codec': probe.audio?.codec })

  const plan = planAudioJob({
    container,
    metadata: audioMetadata(media.metadata),
    duration: media.duration,
    probe,
    hasPoster: Boolean(media.posterKey),
    mode: settings.audioRendition,
    existing: lease.result.renditions,
  })
  if (plan.failure) {
    throw fail(plan.failure, plan.failure === 'TOO_LONG'
      ? `Durée (${Math.round(plan.duration ?? 0)} s) au-delà de la limite de ${AUDIO_MAX_DURATION} s : pas de rendu.`
      : 'Aucun son lisible dans le fichier.')
  }

  const encode = async (): Promise<void> => {
    const output = join(dir, 'aac.m4a')
    const args = audioRenditionArgs({ input: source, container, output, audio: probe.audio!.index, copy: plan.copy, channels: plan.channels })
    await ffmpeg(settings, args, {
      timeoutMs: encodeTimeoutMs(plan.duration, AUDIO_MAX_DURATION),
      maxOutputSeconds: AUDIO_MAX_DURATION,
      signal,
      onProgress: (seconds) => {
        if (plan.duration) progress.progress(seconds / plan.duration)
      },
    })
    progress.step('verify')
    const checked = await verifyRendition(output, plan)
    media = await saveRendition(media, lease, 'aac', output, {
      width: null,
      height: null,
      duration: checked.duration,
      codecs: checked.metadata.codecs ?? 'mp4a.40.2',
      bitrate: checked.metadata.bitrate,
    })
  }

  const cover = async (): Promise<void> => {
    const output = join(dir, 'cover')
    try {
      await ffmpeg(settings, audioCoverArgs({ input: source, container, output, picture: probe.picture! }), { timeoutMs: POSTER_TIMEOUT_MS, signal })
      const saved = await setServerPoster(media, lease, output, null)
      if (saved) media = saved
    }
    catch (error) {
      if (signal.aborted || error instanceof JobLost || error instanceof VideoToolError) throw error
      // Pochette : jamais un échec de la tâche, le son reste lisible.
      log.warn('media.cover.failed', { mediaId: lease.mediaId }, error)
      addWarning(lease.result, 'poster_failed')
    }
  }

  const runStep = async (step: JobStep): Promise<void> => {
    progress.step(step)
    if (step === 'audio') await encode()
    else if (step === 'poster') await cover()
    if (!lease.result.steps.includes(step)) lease.result.steps.push(step)
  }
  for (const step of plan.steps) await withSpan(step === 'audio' ? 'audio.aac' : 'audio.cover', {}, () => runStep(step))

  // Plus d'écriture d'avancement après la fin (elle serait refusée : la tâche n'est plus en cours).
  await progress.stop()
  await completeProcessingJob(lease, lease.result)
}
