import { constants, createWriteStream } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline as streamPipeline } from 'node:stream/promises'
import { JOB_HEARTBEAT_MS, JOB_PROGRESS_WRITE_MS, type JobStep, truncateText, type VideoJobErrorCode, type VideoJobWarning } from '#shared/utils/video-processing'
import { AudioProbeError } from '../media/audio/analysis'
import { findMedia } from '../media/service'
import { VideoProbeError } from '../media/video/source'
import { useMediaStorage } from '../storage'
import { log } from '../log'
import { detached, withSpan } from '../tracing'
import type { FfmpegCapabilities } from './ffmpeg'
import { type JobFailure, type JobLease, JobLost, type JobResult, progressData, renewLease } from './jobs'
import { isMissingTool, type RunResult, runTool, toolFailure, VideoToolError } from './run'
import type { VideoProcessingSettings } from './settings'

/**
 * Outils communs aux tâches vidéo (pipeline.ts) et audio (audio-job.ts) : échecs et leur suite, avancement et bail,
 * fichier source, lancement de ffmpeg, tolérance de durée.
 */

/**
 * Contexte d'une tâche en cours. Le résultat accumulé est `lease.result` (étapes, avertissements, rendus) :
 * `saveRendition` le remplace quand un rendu est enregistré, il est donc toujours relu sur le bail.
 */
export interface JobContext {
  settings: VideoProcessingSettings
  capabilities: FfmpegCapabilities
  dir: string
  signal: AbortSignal
  progress: ProgressTracker
}

/** Échec d'une étape, avec sa suite (nouvel essai ou non). */
export class StepFailure extends Error {
  constructor(readonly failure: JobFailure) {
    super(failure.detail)
    this.name = 'StepFailure'
  }

  get code(): VideoJobErrorCode {
    return this.failure.code
  }
}

export function fail(code: VideoJobErrorCode, detail: string, retryable = false): StepFailure {
  return new StepFailure({ code, detail, retryable })
}

/**
 * Lancement de ffmpeg en échec : délai dépassé, processus tué par un signal (mémoire, machine chargée)
 * ou disque plein → passager ; sinon (fichier refusé par ffmpeg) → déterministe, un nouvel essai
 * donnerait la même chose.
 */
/** Écriture de la sortie impossible (disque plein, dossier supprimé, erreur d'E/S) : passagère, pas un défaut du fichier. */
const WRITE_FAILURE = /No space left on device|Input\/output error|Error writing trailer|Unable to re-open .* output file|No such file or directory/i

function runFailure(result: RunResult): StepFailure {
  const error = toolFailure(result, 'CONVERSION_FAILED')
  const transient = error.code === 'TIMEOUT'
    || (error.code === 'CONVERSION_FAILED' && result.code === null)
    || WRITE_FAILURE.test(result.stderrTail)
  return fail(error.code, error.message, transient)
}

/** Échec d'un essai d'après l'erreur levée (voir l'en-tête). */
export function classifyFailure(error: unknown): JobFailure {
  if (error instanceof StepFailure) return error.failure
  if (error instanceof VideoToolError) return { code: error.code, detail: error.message, retryable: error.code === 'TIMEOUT' }
  if (error instanceof VideoProbeError || error instanceof AudioProbeError) return { code: 'CONVERSION_FAILED', detail: truncateText(`Sortie illisible : ${error.message}`), retryable: false }
  // Erreurs du service des médias (mediaError) : conflit ou file d'images pleine → passagères ; sortie
  // refusée (type, genre, fichier illisible) → déterministe.
  const http = error as { statusCode?: number, data?: { code?: string } } | null
  if (typeof http?.statusCode === 'number') {
    const transient = http.statusCode === 409 || http.statusCode === 503 || http.statusCode >= 500
    return { code: 'CONVERSION_FAILED', detail: truncateText(`Enregistrement refusé (${http.data?.code ?? http.statusCode}).`), retryable: transient }
  }
  // Stockage, base, système : passager. Le message complet (chemins du serveur, noms d'utilisateur)
  // reste dans le journal ; la fiche ne reçoit qu'un résumé fixe et le code système (EACCES, ENOSPC…),
  // sans parler d'un nouvel essai : le même détail est gardé en échec définitif, et la fiche montre déjà
  // les essais et le prochain essai.
  log.error('video.job.internal_error', {}, error)
  const code = (error as NodeJS.ErrnoException | null)?.code
  const known = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? ` (${code})` : ''
  return { code: 'CONVERSION_FAILED', detail: `Erreur interne${known}.`, retryable: true }
}

export function addWarning(result: JobResult, warning: VideoJobWarning): void {
  if (!result.warnings.includes(warning)) result.warnings.push(warning)
}

// ─── Avancement et bail ──────────────────────────────────────────────────────

/** Avancement d'une tâche : étape (écrite aussitôt), progression (au plus toutes les 5 s), bail (toutes les 30 s). */
export interface ProgressTracker {
  step: (step: JobStep) => void
  progress: (value: number) => void
  stop: () => Promise<void>
}

export function trackProgress(lease: JobLease, onLost: () => void): ProgressTracker {
  let step: JobStep | null = null
  let progress: number | null = null
  let lastWrite = 0
  let writing: Promise<void> | null = null
  let again = false
  let stopped = false

  const write = async (): Promise<void> => {
    lastWrite = Date.now()
    try {
      const kept = await renewLease(await usePrisma(), lease, new Date(), progressData(step, progress))
      if (!kept) onLost()
    }
    catch (error) {
      // Base momentanément indisponible : le bail (2 min) laisse le temps d'un nouvel essai.
      log.warn('video.job.progress_failed', { jobId: lease.id }, error)
    }
  }
  const flush = (): void => {
    if (stopped) return
    if (writing) {
      again = true
      return
    }
    // Hors de la trace de la tâche : une écriture toutes les 5 s, parfois pendant des heures.
    writing = detached(write).finally(() => {
      writing = null
      if (again) {
        again = false
        flush()
      }
    })
  }
  const heartbeat = setInterval(flush, JOB_HEARTBEAT_MS)
  heartbeat.unref()

  return {
    step(next) {
      step = next
      progress = null
      flush()
    },
    progress(value) {
      progress = value
      if (Date.now() - lastWrite >= JOB_PROGRESS_WRITE_MS) flush()
    },
    async stop() {
      stopped = true
      clearInterval(heartbeat)
      await writing
    },
  }
}

// ─── Fichiers ────────────────────────────────────────────────────────────────

/**
 * Original de la tâche en fichier local : lu en place (stockage local, en lecture seule) ou copié dans le
 * dossier de la tâche. Introuvable : le média est relu ; fichier changé entre-temps → tâche caduque,
 * sinon échec définitif `SOURCE_MISSING`.
 */
export async function sourceFile(lease: JobLease, dir: string, signal: AbortSignal): Promise<string> {
  const storage = await useMediaStorage()
  const local = storage.localPath?.(lease.sourceKey)
  if (local) {
    try {
      await access(local, constants.R_OK)
      return local
    }
    catch {
      return missingSource(lease)
    }
  }
  if (!await storage.stat(lease.sourceKey)) return missingSource(lease)
  const path = join(dir, 'source')
  await streamPipeline(await storage.getStream(lease.sourceKey), createWriteStream(path), { signal })
  return path
}

async function missingSource(lease: JobLease): Promise<never> {
  const media = await findMedia(lease.mediaId)
  if (!media || media.deletedAt || media.storageKey !== lease.sourceKey) throw new JobLost('Fichier du média remplacé.')
  throw fail('SOURCE_MISSING', 'Fichier original introuvable dans le stockage.')
}

/** Lance ffmpeg ; échec → StepFailure, arrêt demandé → raison du signal, ffmpeg introuvable → VideoToolError. */
export async function ffmpeg(settings: VideoProcessingSettings, args: string[], options: { timeoutMs: number, signal: AbortSignal, onProgress?: (seconds: number) => void, maxOutputSeconds?: number }): Promise<void> {
  let result: RunResult
  try {
    // Développement : ffmpeg reste dans le groupe du terminal, arrêté avec `nuxt dev` (run.ts, `detached`).
    result = await withSpan('ffmpeg', {}, () => runTool(settings.ffmpegPath, { args, memoryLimit: settings.memoryLimit, detached: !import.meta.dev, ...options }))
  }
  catch (error) {
    if (isMissingTool(error)) throw new VideoToolError('FFMPEG_UNAVAILABLE', 'ffmpeg introuvable ou impossible à lancer.')
    // Machine momentanément saturée (EAGAIN, EMFILE, ENOMEM) : nouvel essai, la boucle continue (détail
    // gardé tel quel en échec définitif : rien sur un nouvel essai).
    const code = (error as NodeJS.ErrnoException | null)?.code
    throw fail('CONVERSION_FAILED', `Lancement de ffmpeg impossible${typeof code === 'string' ? ` (${code})` : ''}.`, true)
  }
  if (result.aborted) {
    options.signal.throwIfAborted()
    throw fail('CONVERSION_FAILED', 'Opération interrompue.', true)
  }
  if (result.code !== 0) throw runFailure(result)
}

// ─── Vérification des sorties ────────────────────────────────────────────────

/** Écart de durée toléré : 0,5 s ou 2 % (cadence plafonnée, son plus long que l'image) ; 2 s ou 10 % d'une durée estimée. */
export function durationTolerance(reference: number, estimated: boolean): number {
  return estimated ? Math.max(2, reference * 0.1) : Math.max(0.5, reference * 0.02)
}
