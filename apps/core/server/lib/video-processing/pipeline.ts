import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { type VideoContainer, VIDEO_CONTAINER_BY_MIME, type VideoHdrTransfer, videoMetadata } from '#shared/utils/video'
import {
  HLS_AUDIO_NAME,
  HLS_SEGMENT_DURATION,
  isProcessedKind,
  type JobStep,
  type RenditionName,
  truncateText,
} from '#shared/utils/video-processing'
import type { Media } from '../../generated/prisma/client'
import {
  applyProbeResult,
  catchUpProcessing,
  claimProcessingJob,
  commitRewrittenFile,
  completeProcessingJob,
  failProcessingJob,
  findMedia,
  reapProcessingJobs,
  releaseProcessingJob,
  type RenditionFile,
  saveRendition,
  saveStreamPackage,
  setServerPoster,
  type StreamPackageFile,
  type StreamPackageInput,
} from '../media/service'
import { probeVideoFile, type VideoProbe, VideoProbeError } from '../media/video/probe'
import { av1Args, h264Args, hlsArgs, isSanitizableContainer, MAX_OUTPUT_SIZE, MAX_RENDITION_FPS, posterArgs, sanitizeArgs, streamRenditionArgs, webmRepairArgs } from './args'
import { processAudioJob } from './audio-job'
import { useFfmpegCapabilities } from './ffmpeg'
import { runFfprobe } from './ffprobe'
import {
  alignedSegments,
  averageBitrate,
  HLS_AUDIO_CODECS,
  type HlsRung,
  MAX_PLAYLIST_BYTES,
  type MediaPlaylist,
  parseMediaPlaylist,
  peakBitrate,
  PlaylistError,
  playlistDuration,
  playlistEnd,
  writeMediaPlaylist,
} from './hls'
import { addWarning, classifyFailure, durationTolerance, fail, ffmpeg, type JobContext, sourceFile, StepFailure, trackProgress } from './job-tools'
import { expireLease, type JobLease, JobLost } from './jobs'
import { frameLuminance, planVideoJob, POSTER_DARK_LUMINANCE, posterTimes, type VideoJobPlan } from './plan'
import { createJobRunner, type JobRunner, RunnerHalt, RunnerStopping } from './runner'
import { encodeTimeoutMs, POSTER_TIMEOUT_MS, REMUX_TIMEOUT_MS, VideoToolError } from './run'
import type { VideoProcessingSettings } from './settings'
import { parseWorkerId, useWorkerId } from './worker-id'
import { log } from '../log'
import { type Span, withSpan, withTrace } from '../tracing'

/**
 * Exécution d'une tâche prise dans la file (phase D3, architecture § 32, DD28 à DD31). Étapes d'une vidéo ci-dessous ;
 * celles d'un son dans audio-job.ts (audio A2), avec le même contrôle, le même bail et la même suite d'un échec :
 *   1. contrôle : le média existe, n'est pas dans la corbeille, et son fichier est celui de la tâche ;
 *   2. fichier source lu en place (stockage local) ou copié dans le dossier temporaire de la tâche (S3 :
 *      ffmpeg doit pouvoir se déplacer dans le fichier, `moov` en fin) ;
 *   3. `probe` (ffprobe) → résultat enregistré (formats convertis : dimensions, durée, codecs) → plan
 *      (plan.ts, fonction pure) → étapes dans l'ordre, chacune sautée quand elle ne sert à rien ; le
 *      streaming (`hls`, phase D4) passe avant le rendu H.264, qui en est alors tiré par simple copie ;
 *   4. **chaque sortie est vérifiée par le lecteur de D1** (codec, dimensions, durée ± 0,5 s ou 2 %, taille)
 *      avant d'être enregistrée ; sinon elle est jetée (`CONVERSION_FAILED`) ;
 *   5. fin : média « prêt » (avertissements dans `result`) ou « en échec » (code + résumé sans chemin).
 * Pendant le calcul : étape et avancement écrits au plus toutes les 5 s (tâche seulement, sans
 * invalidation des caches), bail renouvelé toutes les 30 s ; un bail perdu (tâche annulée par un
 * remplacement, la corbeille ou une relance ; reprise ailleurs) arrête ffmpeg et rien n'est écrit.
 *
 * Erreurs (décision 3 du module D) : passagères (délai, ffmpeg tué par un signal, disque plein, stockage
 * ou base indisponibles) → nouvel essai différé ; déterministes (pas de vidéo, illisible, trop longue,
 * original absent, sortie refusée par la vérification) → échec aussitôt ; ffmpeg introuvable → tâche
 * rendue sans compter d'essai et boucle de ce processus arrêtée (processus mal configuré).
 */

/**
 * Préfixe des dossiers temporaires des tâches : `surge-media-job-<installation>-<tâche>-<aléa>`. Le dossier
 * temporaire du système peut être partagé par plusieurs installations (préproduction et production sur
 * une même machine, serveur de développement à côté d'une build) : chacune ne nettoie que les siens.
 */
export const JOB_DIR_PREFIX = 'surge-media-job-'
/** Nettoyage des dossiers temporaires abandonnés (processus arrêté net) : au démarrage, puis toutes les… */
const CLEANUP_INTERVAL_MS = 15 * 60_000
/**
 * Rattrapage (médias « en attente » sans tâche) : au démarrage, puis toutes les… — filet de sécurité :
 * une restauration ou une duplication faite pendant que le serveur web croyait le traitement inactif
 * (cache de 30 s, processus de travail tout juste revenu) ne reste pas sans tâche jusqu'au redémarrage.
 */
const CATCH_UP_INTERVAL_MS = 5 * 60_000

let installation: string | undefined

/**
 * Identifiant court de l'installation, pour les dossiers temporaires : même base (DATABASE_URL) et même
 * dossier de lancement (chemins relatifs de SQLite et du stockage local) = même file de tâches. Le
 * serveur web et un processus de travail lancés depuis le même dossier partagent donc leurs dossiers,
 * ce qui est voulu : la base dit lesquels sont vivants.
 */
export function jobDirPrefix(): string {
  installation ??= createHash('sha256').update(`${process.cwd()}\n${process.env.DATABASE_URL ?? ''}`).digest('hex').slice(0, 8)
  return `${JOB_DIR_PREFIX}${installation}-`
}

// ─── Vérification des sorties ────────────────────────────────────────────────

interface Expectation {
  /** Codec vidéo attendu (code du lecteur de D1), null = non contrôlé. */
  codec: string | null
  /** Durée de référence (s), null si inconnue. */
  duration: number | null
  /** Référence estimée (WebM sans durée) : tolérance élargie. */
  estimated: boolean
  /** Dimensions exactes attendues (rendus). */
  size?: { width: number, height: number }
  /** Son attendu (rendus) ; undefined = non contrôlé. */
  audio?: boolean
  /** Plus aucune piste de métadonnées (retrait). */
  noDataTracks?: boolean
  /** Durée écrite dans le fichier (réparation d'un WebM). */
  exactDuration?: boolean
}

/**
 * Vérifie une sortie de ffmpeg avec le lecteur de D1 (§ 32, étape `verify`) : présente, non vide, sous
 * 2 Gio − 1 (`-fs` peut déborder de quelques Kio), lisible, codec, dimensions, son, durée. Renvoie
 * l'analyse (enregistrée avec le rendu).
 */
async function verifyOutput(path: string, mimeType: string, expect: Expectation): Promise<VideoProbe> {
  const info = await stat(path).catch(() => null)
  if (!info || info.size === 0) throw fail('CONVERSION_FAILED', 'Aucune sortie écrite.')
  if (info.size > MAX_OUTPUT_SIZE) throw fail('CONVERSION_FAILED', 'Sortie trop volumineuse (2 Gio au plus).')
  let probe: VideoProbe
  try {
    probe = await probeVideoFile(path, mimeType)
  }
  catch (error) {
    if (error instanceof VideoProbeError) throw fail('CONVERSION_FAILED', truncateText(`Sortie illisible : ${error.message}`))
    throw error
  }
  const { metadata } = probe
  if (expect.codec && metadata.videoCodec !== expect.codec) throw fail('CONVERSION_FAILED', `Codec de sortie inattendu (${metadata.videoCodec ?? '?'}).`)
  if (expect.size && (probe.width !== expect.size.width || probe.height !== expect.size.height)) {
    throw fail('CONVERSION_FAILED', `Dimensions de sortie inattendues (${probe.width} × ${probe.height}).`)
  }
  if (expect.audio !== undefined && metadata.hasAudio !== expect.audio) throw fail('CONVERSION_FAILED', expect.audio ? 'Son absent de la sortie.' : 'Son inattendu dans la sortie.')
  if (expect.noDataTracks && metadata.dataTracks.length > 0) throw fail('CONVERSION_FAILED', `Piste de métadonnées encore présente (${metadata.dataTracks.join(', ')}).`)
  if (expect.exactDuration && (probe.duration === null || metadata.durationEstimated)) throw fail('CONVERSION_FAILED', 'Durée toujours absente de la sortie.')
  if (expect.duration !== null) {
    if (probe.duration === null) throw fail('CONVERSION_FAILED', 'Durée de la sortie inconnue.')
    const gap = Math.abs(probe.duration - expect.duration)
    if (gap > durationTolerance(expect.duration, expect.estimated)) {
      throw fail('CONVERSION_FAILED', `Durée de sortie inattendue (${probe.duration} s au lieu de ${expect.duration} s).`)
    }
  }
  return probe
}

/** Caractéristiques d'un rendu vidéo vérifié, telles qu'elles sont enregistrées. */
function renditionFile(probe: VideoProbe): RenditionFile {
  const { codecs, videoCodec, audioCodec, bitrate } = probe.metadata
  return { width: probe.width, height: probe.height, duration: probe.duration, codecs: codecs ?? [videoCodec, audioCodec].filter(Boolean).join(','), bitrate }
}

// ─── Streaming (phase D4) ────────────────────────────────────────────────────

/** Boîtes ISO BMFF par lesquelles peut commencer un segment CMAF (`styp` facultatif, index `sidx`, fragment `moof`). */
const SEGMENT_START_BOXES = new Set(['styp', 'sidx', 'moof'])

/**
 * Bornes des plages vérifiées dans le fichier : en-tête d'initialisation au début (`ftyp`), chaque segment au
 * début d'une boîte de segment. Lecture de 8 octets par plage, sans charger le fichier.
 */
async function checkRangeBoundaries(path: string, list: MediaPlaylist): Promise<void> {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(8)
    const boxAt = async (offset: number): Promise<string> => {
      const { bytesRead } = await handle.read(header, 0, 8, offset)
      return bytesRead === 8 ? header.toString('latin1', 4, 8) : ''
    }
    if (await boxAt(list.map.offset) !== 'ftyp') throw fail('CONVERSION_FAILED', 'En-tête d\'initialisation inattendu dans le streaming.')
    for (const segment of list.segments) {
      if (!SEGMENT_START_BOXES.has(await boxAt(segment.range.offset))) throw fail('CONVERSION_FAILED', 'Segment du streaming mal délimité.')
    }
  }
  finally {
    await handle.close()
  }
}

/**
 * Liste d'une définition écrite par ffmpeg : lue (taille bornée), analysée strictement (hls.ts), plages
 * contenues dans le fichier et bien délimitées. Toute anomalie rejette la sortie (`CONVERSION_FAILED`).
 * La liste est mesurée et lue par le même descripteur : pas de course entre la vérification de sa taille et sa
 * lecture, et jamais plus de `MAX_PLAYLIST_BYTES` lus.
 */
async function readStreamPlaylist(dir: string, name: string): Promise<{ path: string, list: MediaPlaylist }> {
  const listPath = join(dir, `${name}.m3u8`)
  const path = join(dir, `${name}.mp4`)
  const [listHandle, info] = await Promise.all([open(listPath, 'r').catch(() => null), stat(path).catch(() => null)])
  let text: string
  try {
    const listInfo = listHandle ? await listHandle.stat() : null
    if (!listHandle || !listInfo?.isFile() || !info || info.size === 0) throw fail('CONVERSION_FAILED', `Streaming : sortie « ${name} » absente.`)
    if (listInfo.size > MAX_PLAYLIST_BYTES) throw fail('CONVERSION_FAILED', 'Streaming : liste trop longue.')
    if (info.size > MAX_OUTPUT_SIZE) throw fail('CONVERSION_FAILED', 'Streaming : fichier trop volumineux (2 Gio au plus).')
    const buffer = Buffer.alloc(listInfo.size)
    const { bytesRead } = await listHandle.read(buffer, 0, listInfo.size, 0)
    text = buffer.toString('utf8', 0, bytesRead)
  }
  finally {
    await listHandle?.close()
  }
  let list: MediaPlaylist
  try {
    list = parseMediaPlaylist(text, `${name}.mp4`)
  }
  catch (error) {
    if (error instanceof PlaylistError) throw fail('CONVERSION_FAILED', truncateText(`Streaming : liste « ${name} » refusée (${error.message})`))
    throw error
  }
  if (playlistEnd(list) > info.size) throw fail('CONVERSION_FAILED', 'Streaming : plages au-delà de la fin du fichier.')
  await checkRangeBoundaries(path, list)
  return { path, list }
}

/** Durée des segments d'une liste comparée à la durée de référence (même tolérance que les rendus). */
function checkStreamDuration(list: MediaPlaylist, reference: number | null, estimated: boolean): void {
  if (reference === null) return
  const duration = playlistDuration(list)
  if (Math.abs(duration - reference) > durationTolerance(reference, estimated)) {
    throw fail('CONVERSION_FAILED', `Durée du streaming inattendue (${Math.round(duration * 1000) / 1000} s au lieu de ${reference} s).`)
  }
}

/** Paquet vérifié, prêt à enregistrer, et ses fichiers locaux (rendu H.264 tiré par copie, affiche). */
interface BuiltStream {
  input: StreamPackageInput
  top: { path: string, width: number, height: number }
  audio: string | null
}

/**
 * Vérification de la sortie du streaming (DD50) avant tout enregistrement : pour chaque définition, liste
 * analysée et réécrite (hls.ts), fichier relu par le lecteur de D1 (H.264, dimensions exactes, sans son),
 * durée ; segments alignés entre les définitions ; son relu par ffprobe (AAC seul, sans image). Débits
 * calculés d'après les plages.
 */
async function buildStreamPackage(
  settings: VideoProcessingSettings,
  dir: string,
  rungs: readonly HlsRung[],
  expect: { audio: boolean, duration: number | null, estimated: boolean, fps: number | null },
  signal: AbortSignal,
): Promise<BuiltStream> {
  const frameRate = expect.fps !== null && expect.fps > 0 ? Math.round(Math.min(expect.fps, MAX_RENDITION_FPS) * 1000) / 1000 : null
  const files: StreamPackageFile[] = []
  const lists: MediaPlaylist[] = []
  for (const rung of rungs) {
    const { path, list } = await readStreamPlaylist(dir, rung.name)
    const checked = await verifyOutput(path, 'video/mp4', { codec: 'avc1', size: { width: rung.width, height: rung.height }, audio: false, duration: null, estimated: expect.estimated })
    const codecs = checked.metadata.codecs
    if (!codecs || !/^avc1.[0-9a-f]{6}$/i.test(codecs)) throw fail('CONVERSION_FAILED', 'Streaming : codec de la vidéo non identifié.')
    checkStreamDuration(list, expect.duration, expect.estimated)
    lists.push(list)
    files.push({
      name: rung.name,
      type: 'video',
      path,
      playlist: writeMediaPlaylist(list, `${rung.name}.mp4`),
      width: checked.width,
      height: checked.height,
      frameRate,
      codecs,
      bandwidth: peakBitrate(list),
      averageBandwidth: averageBitrate(list),
      segments: list.segments.length,
    })
  }
  if (!alignedSegments(lists)) throw fail('CONVERSION_FAILED', 'Streaming : segments non alignés entre les définitions.')

  let audio: string | null = null
  if (expect.audio) {
    const { path, list } = await readStreamPlaylist(dir, HLS_AUDIO_NAME)
    const probe = await runFfprobe(settings, 'mp4', path, signal)
    if (probe.video || probe.audio?.codec !== 'mp4a' || probe.audioStreams.length !== 1) throw fail('CONVERSION_FAILED', 'Streaming : son inattendu.')
    checkStreamDuration(list, expect.duration, expect.estimated)
    files.push({
      name: HLS_AUDIO_NAME,
      type: 'audio',
      path,
      playlist: writeMediaPlaylist(list, `${HLS_AUDIO_NAME}.mp4`),
      width: null,
      height: null,
      frameRate: null,
      codecs: HLS_AUDIO_CODECS,
      bandwidth: peakBitrate(list),
      averageBandwidth: averageBitrate(list),
      segments: list.segments.length,
    })
    audio = path
  }

  const top = rungs[0]!
  return {
    input: { protocol: 'hls', duration: Math.round(playlistDuration(lists[0]!) * 1000) / 1000, segmentDuration: HLS_SEGMENT_DURATION, files },
    top: { path: files[0]!.path, width: top.width, height: top.height },
    audio,
  }
}

// ─── Affiche ─────────────────────────────────────────────────────────────────

interface PosterSource {
  input: string
  container: VideoContainer
  video: number
  width: number
  height: number
  toneMap: VideoHdrTransfer | null
}

/**
 * Image d'affiche (§ 32.3) : premier instant de `posterTimes` dont l'image n'est pas presque noire
 * (luminance moyenne lue par sharp, même seuil que la capture du navigateur), sinon la première image
 * extraite. Un instant au-delà de la fin n'écrit rien (fichier absent : instant suivant). null : aucune.
 */
async function extractPoster(settings: VideoProcessingSettings, source: PosterSource, duration: number | null, dir: string, signal: AbortSignal): Promise<{ path: string, time: number } | null> {
  let first: { path: string, time: number } | null = null
  const times = posterTimes(duration)
  for (const [index, time] of times.entries()) {
    const output = join(dir, `poster-${index}.jpg`)
    const args = posterArgs({ ...source, output, threads: settings.threads, time })
    try {
      await ffmpeg(settings, args, { timeoutMs: POSTER_TIMEOUT_MS, signal })
    }
    catch (error) {
      if (signal.aborted || error instanceof VideoToolError) throw error
      continue
    }
    const info = await stat(output).catch(() => null)
    if (!info || info.size === 0) continue
    const candidate = { path: output, time }
    first ??= candidate
    const { channels } = await sharp(output).stats()
    if (frameLuminance(channels.map(channel => channel.mean)) >= POSTER_DARK_LUMINANCE) return candidate
  }
  return first
}

// ─── Exécution d'une tâche ───────────────────────────────────────────────────

/** Résumé d'un échec du plan (affiché dans la fiche). */
function planFailureDetail(plan: VideoJobPlan, settings: VideoProcessingSettings): string {
  switch (plan.failure) {
    case 'NO_VIDEO_TRACK': return 'Aucune piste vidéo dans le fichier.'
    case 'UNREADABLE': return 'Dimensions de la vidéo invalides ou hors limites.'
    case 'TOO_LONG': return `Durée (${Math.round(plan.duration ?? 0)} s) au-delà de la limite de ${settings.maxDuration} s : pas de rendu.`
    default: return 'Traitement impossible.'
  }
}

/** Contrôle du fichier (le média existe, hors corbeille, même fichier que la tâche), puis étapes de son genre. */
async function processJob(lease: JobLease, context: JobContext, job?: Span): Promise<void> {
  const found = await findMedia(lease.mediaId)
  if (!found || found.deletedAt || !isProcessedKind(found.kind) || found.storageKey !== lease.sourceKey) {
    throw new JobLost('Média supprimé, dans la corbeille ou fichier remplacé.')
  }
  return found.kind === 'AUDIO' ? processAudioJob(lease, found, context, job) : processVideoJob(lease, found, context, job)
}

/** Étapes de la tâche d'une vidéo, jusqu'à l'état final (voir l'en-tête). */
async function processVideoJob(lease: JobLease, found: Media, context: JobContext, job?: Span): Promise<void> {
  const { settings, capabilities, dir, signal, progress } = context
  /** Média relu après chaque écriture (version, métadonnées, affiche). */
  let media: Media = found
  const container = VIDEO_CONTAINER_BY_MIME[media.mimeType]
  if (!container) throw fail('UNREADABLE', `Type de fichier non traité (${media.mimeType}).`)

  progress.step('probe')
  let source = await sourceFile(lease, dir, signal)
  let probe = await withSpan('video.probe', {}, () => runFfprobe(settings, container, source, signal))
  media = await applyProbeResult(media, lease, probe)
  job?.set({ 'surgemedia.video.duration': probe.duration ?? undefined, 'surgemedia.video.width': probe.video?.width, 'surgemedia.video.height': probe.video?.height, 'surgemedia.video.codec': probe.video?.codec })

  const plan = planVideoJob({
    container,
    metadata: videoMetadata(media.metadata),
    duration: media.duration,
    probe,
    hasPoster: Boolean(media.posterKey),
    settings,
    capabilities,
    existing: lease.result.renditions,
    existingStreams: lease.result.streams,
  })
  for (const warning of plan.warnings) addWarning(lease.result, warning)
  if (plan.failure && plan.steps.length === 0) throw fail(plan.failure, planFailureDetail(plan, settings))

  // Durée de référence des vérifications et des délais : celle du plan, puis celle des réécritures.
  let reference = plan.duration
  let estimated = probe.duration === null
  const hdr = probe.video!.hdr
  let h264: { path: string, width: number, height: number } | null = null
  /** Paquet de streaming produit par cet essai : source du rendu H.264 (copie) et de l'affiche. */
  let stream: BuiltStream | null = null

  /** Après une réécriture : nouvelle source (même contenu) et nouvelle analyse (index des flux changés). */
  const rewritten = async (output: string): Promise<void> => {
    source = output
    probe = await runFfprobe(settings, container, source, signal)
    if (probe.duration !== null) {
      reference = probe.duration
      estimated = false
    }
  }

  const runStep = async (step: JobStep, span?: Span): Promise<void> => {
    const video = probe.video
    if (!video) throw fail('NO_VIDEO_TRACK', 'Aucune piste vidéo dans le fichier.')
    progress.step(step)
    switch (step) {
      case 'sanitize': {
        if (!isSanitizableContainer(container)) break
        const output = join(dir, `sanitized.${container}`)
        await ffmpeg(settings, sanitizeArgs({ input: source, container, output, video: video.index, audio: probe.audioIndexes }), { timeoutMs: REMUX_TIMEOUT_MS, signal })
        progress.step('verify')
        const before = videoMetadata(media.metadata)
        await verifyOutput(output, media.mimeType, { codec: before?.videoCodec ?? null, duration: reference, estimated, noDataTracks: true })
        media = await commitRewrittenFile(media, output, { lease, rewrite: 'dataTracks', hdr })
        await rewritten(output)
        break
      }
      case 'repair': {
        const output = join(dir, 'repaired.webm')
        await ffmpeg(settings, webmRepairArgs({ input: source, output, video: video.index, audio: probe.audioIndexes }), { timeoutMs: REMUX_TIMEOUT_MS, signal })
        progress.step('verify')
        await verifyOutput(output, 'video/webm', { codec: null, duration: reference, estimated: true, exactDuration: true })
        media = await commitRewrittenFile(media, output, { lease, rewrite: 'webmIndex', hdr })
        await rewritten(output)
        break
      }
      case 'hls': {
        const rungs = plan.hls!
        const outputDir = join(dir, 'hls')
        await mkdir(outputDir, { recursive: true })
        const audio = probe.audio?.index ?? null
        const args = hlsArgs({
          input: source,
          container,
          outputDir,
          threads: settings.threads,
          streams: { video: video.index, audio },
          rungs,
          fps: video.fps,
          toneMap: plan.toneMap ? video.hdr : null,
          preset: settings.preset,
        })
        try {
          await ffmpeg(settings, args, {
            timeoutMs: encodeTimeoutMs(reference, settings.maxDuration),
            maxOutputSeconds: settings.maxDuration,
            signal,
            onProgress: (seconds) => {
              if (reference) progress.progress(seconds / reference)
            },
          })
          progress.step('verify')
          const built = await buildStreamPackage(settings, outputDir, rungs, { audio: audio !== null, duration: reference, estimated, fps: video.fps }, signal)
          media = await saveStreamPackage(media, lease, built.input)
          stream = built
        }
        catch (error) {
          // Le streaming s'ajoute à la lecture progressive de D3 : un échec **déterministe** (sortie refusée par la
          // vérification, définition au-delà de 2 Gio, ffmpeg qui refuse le fichier) devient une remarque et la tâche
          // continue (rendu, affiche), au lieu de priver la vidéo de tout le reste. Arrêt, bail perdu, ffmpeg
          // absent ou erreur passagère : remontés tels quels (nouvel essai de toute la tâche).
          if (signal.aborted || !(error instanceof StepFailure) || error.failure.retryable) throw error
          log.warn('video.stream.failed', { jobId: lease.id, mediaId: lease.mediaId, code: error.failure.code, detail: error.failure.detail })
          span?.set({ 'error.type': error.failure.code })
          addWarning(lease.result, 'streaming_failed')
          await rm(outputDir, { recursive: true, force: true }).catch(() => {})
          return
        }
        break
      }
      case 'transcode':
      case 'av1': {
        const name: RenditionName = step === 'transcode' ? 'h264' : 'av1'
        const target = plan.target!
        const output = join(dir, name === 'h264' ? 'h264.mp4' : 'av1.webm')
        // Rendu H.264 tiré du streaming de cet essai (DD41) : copie de la meilleure définition et du son,
        // aux mêmes dimensions que le rendu attendu ; sinon (échelle sans 1080p, reprise après un arrêt),
        // encodage comme en D3.
        if (name === 'h264' && stream && stream.top.width === target.width && stream.top.height === target.height) {
          await ffmpeg(settings, streamRenditionArgs({ video: stream.top.path, audio: stream.audio, output }), { timeoutMs: REMUX_TIMEOUT_MS, signal })
          progress.step('verify')
          const copied = await verifyOutput(output, 'video/mp4', { codec: 'avc1', size: target, audio: probe.audio !== null, duration: reference, estimated })
          media = await saveRendition(media, lease, name, output, renditionFile(copied))
          h264 = { path: output, width: target.width, height: target.height }
          break
        }
        const encode = {
          input: source,
          container,
          output,
          threads: settings.threads,
          streams: { video: video.index, audio: probe.audio?.index ?? null },
          target,
          fps: video.fps,
          toneMap: plan.toneMap ? video.hdr : null,
        }
        const args = name === 'h264' ? h264Args({ ...encode, preset: settings.preset, crf: settings.crf }) : av1Args(encode)
        await ffmpeg(settings, args, {
          timeoutMs: encodeTimeoutMs(reference, settings.maxDuration),
          maxOutputSeconds: settings.maxDuration,
          signal,
          onProgress: (seconds) => {
            if (reference) progress.progress(seconds / reference)
          },
        })
        progress.step('verify')
        const checked = await verifyOutput(output, name === 'h264' ? 'video/mp4' : 'video/webm', {
          codec: name === 'h264' ? 'avc1' : 'av01',
          size: target,
          audio: probe.audio !== null,
          duration: reference,
          estimated,
        })
        media = await saveRendition(media, lease, name, output, renditionFile(checked))
        if (name === 'h264') h264 = { path: output, width: target.width, height: target.height }
        break
      }
      case 'poster': {
        // Depuis le rendu H.264 quand il existe (couleurs SDR déjà converties), sinon depuis la meilleure
        // définition du streaming (SDR aussi), sinon depuis la source.
        const sdr = h264 ?? stream?.top ?? null
        const posterSource: PosterSource = sdr
          ? { input: sdr.path, container: 'mp4', video: 0, width: sdr.width, height: sdr.height, toneMap: null }
          : { input: source, container, video: video.index, width: video.width, height: video.height, toneMap: plan.toneMap ? video.hdr : null }
        try {
          const picked = await extractPoster(settings, posterSource, reference, dir, signal)
          const saved = picked ? await setServerPoster(media, lease, picked.path, picked.time) : null
          if (saved) media = saved
          else if (!picked) addWarning(lease.result, 'poster_failed')
        }
        catch (error) {
          if (signal.aborted || error instanceof JobLost || error instanceof VideoToolError) throw error
          // Affiche : jamais un échec de la tâche, la vidéo reste utilisable.
          log.warn('video.poster.failed', { jobId: lease.id, mediaId: lease.mediaId }, error)
          addWarning(lease.result, 'poster_failed')
        }
        break
      }
      default:
        break
    }
    if (!lease.result.steps.includes(step)) lease.result.steps.push(step)
  }
  for (const step of plan.steps) await withSpan(`video.${step === 'transcode' ? 'h264' : step}`, {}, span => runStep(step, span))

  // Trop longue : étapes sans réencodage faites (positions GPS retirées, affiche), puis échec sans nouvel essai.
  if (plan.failure) throw fail(plan.failure, planFailureDetail(plan, settings))
  // Plus d'écriture d'avancement après la fin (elle serait refusée : la tâche n'est plus en cours).
  await progress.stop()
  await completeProcessingJob(lease, lease.result)
}

/**
 * Exécute une tâche prise (boucle runner.ts) ; `stop` = arrêt du processus. Ne rejette jamais, sauf
 * `RunnerHalt` (ffmpeg introuvable : la tâche est rendue à la file et la boucle de ce processus s'arrête).
 */
export function runVideoJob(lease: JobLease, stop: AbortSignal, settings: VideoProcessingSettings): Promise<void> {
  const attributes = { 'surgemedia.video.job.id': lease.id, 'surgemedia.media.id': lease.mediaId, 'surgemedia.video.attempt': lease.attempts + 1 }
  return withTrace('video.job', attributes, span => executeJob(lease, stop, settings, span))
}

async function executeJob(lease: JobLease, stop: AbortSignal, settings: VideoProcessingSettings, span?: Span): Promise<void> {
  const controller = new AbortController()
  const abort = (reason: unknown) => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  const onStop = () => abort(stop.reason ?? new RunnerStopping())
  if (stop.aborted) onStop()
  else stop.addEventListener('abort', onStop, { once: true })
  const progress = trackProgress(lease, () => abort(new JobLost()))
  let dir: string | null = null

  try {
    dir = await mkdtemp(join(tmpdir(), `${jobDirPrefix()}${lease.id.replace(/[^\w]/g, '')}-`))
    const capabilities = await useFfmpegCapabilities()
    if (!capabilities.ok) throw new VideoToolError('FFMPEG_UNAVAILABLE', 'ffmpeg introuvable ou inutilisable.')
    await processJob(lease, { settings, capabilities, dir, signal: controller.signal, progress }, span)
    span?.set({ 'surgemedia.video.outcome': 'done' })
  }
  catch (error) {
    await progress.stop()
    await settle(lease, error, controller.signal, span)
  }
  finally {
    await progress.stop()
    stop.removeEventListener('abort', onStop)
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((error: unknown) => log.warn('video.temp.failed', { jobId: lease.id }, error))
  }
}

/** Suite d'une tâche interrompue ou en échec (voir l'en-tête). */
async function settle(lease: JobLease, error: unknown, signal: AbortSignal, span?: Span): Promise<void> {
  const reason = signal.aborted ? signal.reason : null
  const result = lease.result
  try {
    if (reason instanceof RunnerStopping) {
      span?.set({ 'surgemedia.video.outcome': 'released' })
      await releaseProcessingJob(lease, result)
      return
    }
    if (reason instanceof JobLost || error instanceof JobLost) {
      span?.set({ 'surgemedia.video.outcome': 'lost' })
      // Tâche annulée (remplacement, corbeille, relance) ou reprise ailleurs : l'écriture, conditionnée au
      // bail, ne fait rien. Encore à nous (média modifié d'une façon imprévue) : essai compté, nouvel essai
      // différé puis échec définitif, l'état du média suivant chaque fois — jamais une vidéo laissée « en
      // cours » sans tâche (sa diffusion publique pourrait rester retenue).
      await failProcessingJob(lease, { code: 'CONVERSION_FAILED', detail: 'Traitement interrompu : média modifié pendant le calcul.', retryable: true }, result)
      return
    }
    if (error instanceof VideoToolError && error.code === 'FFMPEG_UNAVAILABLE') {
      await releaseProcessingJob(lease, result)
      throw new RunnerHalt(error.message, lease.id)
    }
    const failure = classifyFailure(error)
    const outcome = await failProcessingJob(lease, failure, result)
    if (span) {
      span.set({ 'error.type': failure.code, 'surgemedia.video.outcome': outcome })
      span.failed = true
    }
    if (outcome !== 'lost') {
      log.warn(outcome === 'retry' ? 'video.job.retry' : 'video.job.failed', { jobId: lease.id, mediaId: lease.mediaId, code: failure.code, detail: failure.detail })
    }
  }
  catch (settleError) {
    if (settleError instanceof RunnerHalt) throw settleError
    // Base indisponible : la tâche reste RUNNING, reprise à l'expiration de son bail.
    log.error('video.job.settle_failed', { jobId: lease.id }, settleError)
  }
}

// ─── Dossiers temporaires, boucle du processus ───────────────────────────────

/**
 * Supprime les dossiers temporaires de tâches qui ne sont plus en cours (processus arrêté net : ffmpeg
 * orphelin, sorties à moitié écrites). Un dossier n'est supprimé que si sa tâche n'est pas en cours avec
 * un bail valide : jamais celui d'une tâche vivante d'un autre processus de la même machine.
 */
export async function cleanupJobDirectories(): Promise<number> {
  const root = tmpdir()
  const prefix = jobDirPrefix()
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const prisma = await usePrisma()
  let removed = 0
  for (const entry of entries) {
    // Dossiers de cette installation seulement (préfixe : voir JOB_DIR_PREFIX).
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue
    const jobId = entry.name.slice(prefix.length).split('-')[0] ?? ''
    const live = jobId
      ? await prisma.mediaJob.count({ where: { id: jobId, status: 'RUNNING', leaseUntil: { gt: new Date() } } })
      : 0
    if (live > 0) continue
    await rm(join(root, entry.name), { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
      .then(() => removed++)
      .catch(() => {})
  }
  return removed
}

/**
 * Développement seulement : tâches encore « en cours » au nom d'un processus de cette machine qui
 * n'existe plus (`nuxt dev` arrêté par Ctrl+C, qui n'appelle pas le crochet `close`) : leur bail est
 * rendu échu tout de suite, la reprise ordinaire s'en charge (un essai compté) sans attendre 2 min. Pas
 * en production : deux conteneurs peuvent partager un nom d'hôte avec des pid indépendants.
 */
export async function expireDeadHolderLeases(): Promise<number> {
  const self = parseWorkerId(useWorkerId())
  if (!self) return 0
  const prisma = await usePrisma()
  const running = await prisma.mediaJob.findMany({ where: { status: 'RUNNING', lockedBy: { startsWith: `${self.host}:` } } })
  let expired = 0
  for (const job of running) {
    const holder = job.lockedBy ? parseWorkerId(job.lockedBy) : null
    if (!holder || holder.host !== self.host || holder.pid === process.pid || processAlive(holder.pid)) continue
    if (await expireLease(prisma, { id: job.id, lockedBy: job.lockedBy! }, new Date())) expired++
  }
  return expired
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    // EPERM : le processus existe (autre utilisateur).
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Boucle d'exécution des tâches de ce processus (plugin 0.video-processing.ts) : prise des tâches,
 * exécution, entretien (baux échus toutes les 30 s ; dossiers temporaires abandonnés tous les quarts
 * d'heure, et aussitôt après la reprise d'un bail échu : celui de l'essai interrompu, souvent sur cette
 * machine, peut peser autant que la vidéo ; rattrapage toutes les 5 min). `onHalt` : ffmpeg devenu
 * inutilisable (superviseur, runner.ts).
 */
export function createVideoJobRunner(settings: VideoProcessingSettings, workerId: string, onHalt?: (error: RunnerHalt) => void): JobRunner {
  let lastCleanup = 0
  // Le rattrapage vient d'être fait au démarrage (plugin) : le premier passage attend l'intervalle.
  let lastCatchUp = Date.now()
  return createJobRunner<JobLease>({
    concurrency: settings.concurrency,
    claim: () => claimProcessingJob(workerId),
    execute: (lease, signal) => runVideoJob(lease, signal, settings),
    onHalt,
    maintenance: async () => {
      const reaped = await reapProcessingJobs()
      for (const job of reaped) {
        log.warn(job.outcome === 'retry' ? 'video.job.lease_expired' : 'video.job.lease_lost', { jobId: job.id, mediaId: job.mediaId })
      }
      if (reaped.length > 0 || Date.now() - lastCleanup >= CLEANUP_INTERVAL_MS) {
        lastCleanup = Date.now()
        await cleanupJobDirectories()
      }
      if (Date.now() - lastCatchUp >= CATCH_UP_INTERVAL_MS) {
        lastCatchUp = Date.now()
        const caught = await catchUpProcessing()
        if (caught > 0) log.info('video.jobs.recreated', { count: caught })
      }
    },
    onError: (error) => {
      if (error instanceof RunnerHalt) log.error('video.runner.halted', { jobId: error.jobId ?? '-' })
      else log.error('video.runner.failed', {}, error)
    },
  })
}
