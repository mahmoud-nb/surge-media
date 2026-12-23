import { AUDIO_CONTAINER_BY_MIME, type AudioPreparation, isConvertedAudioContainer, type PlayableAudioContainer } from '#shared/utils/audio'
import { checkMovedChunks, planIsoBmff, plannedSource, PreparationSkip } from '../video/prepare'
import { type ByteSource, VideoProbeError } from '../video/source'
import { AudioProbeError } from './analysis'
import { AUDIO_KEEP_LIST } from './keep'
import { betterCover } from './picture'
import { planFlac } from './prepare-flac'
import { planMpeg } from './prepare-mpeg'
import { planOgg } from './prepare-ogg'
import { planWav } from './prepare-wav'
import { planWebm } from './prepare-webm'
import { type AudioProbe, probeAudio } from './probe'
import type { AudioRewrite } from './rewrite'
import type { LogFunction } from '../../log'

/**
 * Préparation d'un son à l'envoi (.claude/architecture-audio.md § 7, DA5, DA6) : métadonnées descriptives
 * retirées par liste de conservation (keep.ts), pochette intégrée retirée et rendue au métier (image d'affiche),
 * sans ffmpeg, en un seul passage. MP3, FLAC, WAV et M4A raccourcis ; Ogg et WebM réécrits à taille égale.
 *
 * La sortie est **vérifiée avant toute écriture** : réanalysée (même codec, même fréquence, mêmes canaux, même
 * durée à une trame près, plus de pochette), puis préparée une seconde fois, ce qui ne doit plus rien trouver à
 * retirer ; M4A : blocs d'échantillons comparés. Au moindre écart, ou pour un fichier non géré (Ogg multiplexé ou
 * chaîné, MP4 fragmenté, métadonnées de plus de 32 Mio), le fichier est gardé tel qu'envoyé. Pure, testée.
 */

export interface AudioPreparationOptions {
  metadata: boolean
}

/** NUXT_MEDIA_AUDIO_PREPARE : `metadata` (défaut : retrait des métadonnées et pochette comme affiche) ou `none`. */
export function parseAudioPreparation(raw: unknown, warn: LogFunction = () => {}): AudioPreparationOptions {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : 'metadata'
  if (value === 'metadata' || value === '') return { metadata: true }
  if (value === 'none') return { metadata: false }
  warn('config.value.unknown', { name: 'NUXT_MEDIA_AUDIO_PREPARE', value, allowed: 'metadata, none', fallback: 'metadata' })
  return { metadata: true }
}

export type AudioPreparationOutcome
  = | { status: 'prepared', rewrite: AudioRewrite, probe: AudioProbe }
  /** Rien à retirer (au plus du bourrage) : fichier stocké tel quel. */
    | { status: 'unchanged' }
  /** Fichier non géré ou vérification en échec : stocké tel qu'envoyé. */
    | { status: 'skipped', reason: string }

/** M4A : mécanisme de D2 (video/prepare.ts), liste de conservation des sons, index placé en tête. */
async function planM4a(source: ByteSource): Promise<AudioRewrite | null> {
  const plan = await planIsoBmff(source, { faststart: true, metadata: true }, AUDIO_KEEP_LIST)
  if (!plan) return null
  return {
    pieces: plan.pieces,
    size: plan.size,
    removed: plan.removed,
    cover: betterCover(null, plan.cover ? { type: null, data: plan.cover } : null),
    operations: plan.operations as AudioPreparation[],
    chunks: plan.chunks,
  }
}

const PLANNERS: Record<PlayableAudioContainer, (source: ByteSource) => Promise<AudioRewrite | null>> = {
  mp3: planMpeg,
  m4a: planM4a,
  ogg: planOgg,
  webm: planWebm,
  wav: planWav,
  flac: planFlac,
}

/** Écart de durée admis entre l'original et la sortie (une trame MP3 dure 26 ms). */
const DURATION_TOLERANCE = 0.05
const COMPARED = ['container', 'audioCodec', 'codecs', 'sampleRate', 'channels', 'bitsPerSample', 'playback'] as const

async function verify(source: ByteSource, rewrite: AudioRewrite, mimeType: string, plan: (source: ByteSource) => Promise<AudioRewrite | null>): Promise<{ problem: string } | { probe: AudioProbe }> {
  const output = plannedSource(source, rewrite)
  const [before, after] = [await probeAudio(source, mimeType), await probeAudio(output, mimeType)]
  for (const key of COMPARED) {
    if (before.metadata[key] !== after.metadata[key]) return { problem: `${key} differs after preparation` }
  }
  const [a, b] = [before.duration, after.duration]
  if ((a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > DURATION_TOLERANCE)) {
    return { problem: 'duration differs after preparation' }
  }
  if (after.metadata.hasPicture) return { problem: 'picture still present' }
  if (rewrite.chunks) {
    const moved = await checkMovedChunks(source, plannedSource(source, rewrite), { chunks: rewrite.chunks })
    if (moved) return { problem: moved }
  }
  // Seconde préparation de la sortie : plus rien à retirer.
  const again = await plan(plannedSource(source, rewrite))
  if (again) return { problem: `metadata still present (${again.removed.join(', ')})` }
  return { probe: after }
}

/** Prépare un son (type détecté ou réaffecté) : plan vérifié, rien à faire, ou raison de le garder tel quel. */
export async function prepareAudio(source: ByteSource, mimeType: string): Promise<AudioPreparationOutcome> {
  const container = Object.hasOwn(AUDIO_CONTAINER_BY_MIME, mimeType) ? AUDIO_CONTAINER_BY_MIME[mimeType]! : null
  if (!container || isConvertedAudioContainer(container)) return { status: 'skipped', reason: `not an audio type (${mimeType})` }
  const plan = PLANNERS[container]
  try {
    const rewrite = await plan(source)
    if (!rewrite) return { status: 'unchanged' }
    const checked = await verify(source, rewrite, mimeType, plan)
    if ('problem' in checked) return { status: 'skipped', reason: `verification failed: ${checked.problem}` }
    return { status: 'prepared', rewrite, probe: checked.probe }
  }
  catch (error) {
    if (error instanceof PreparationSkip) return { status: 'skipped', reason: error.message }
    if (error instanceof AudioProbeError || error instanceof VideoProbeError) return { status: 'skipped', reason: `verification failed: ${error.message}` }
    throw error
  }
}
