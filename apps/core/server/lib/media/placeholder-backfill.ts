import { buffer } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Media } from '../../generated/prisma/client'
import { useMediaStorage } from '../storage'
import { computePlaceholder, mediaPlaceholder, savePlaceholder } from './placeholder'
import { useMediaProcessing } from './processing'
import { hasDerivedFiles, previewRequest, resolveDeliverable } from './variants'
import { log } from '../log'

/**
 * Reprise des aperçus de chargement (.claude/architecture-integrations.md § 7.2, IN15) : médias antérieurs à la
 * fonction, ou dont le `preview` existait déjà pour la version courante (aperçu jamais tiré de lui). Par lots,
 * un média à la fois, seulement quand la file des traitements est vide, avec une pause entre deux : la
 * diffusion passe toujours avant. Sans effet quand tout est à jour ; reprise au démarrage suivant si interrompue.
 */

const BATCH = 50
const PAUSE_MS = 200
/** Attente quand des traitements sont en file (envoi en masse, dérivés demandés) avant de réessayer. */
const BUSY_WAIT_MS = 1000

/**
 * Aperçu de chargement d'un média, calculé s'il manque : depuis son `preview` (rendu s'il n'existe pas, ce
 * qui calcule l'aperçu au passage), sinon relu dans le stockage. Renvoie true si un aperçu valable a été
 * écrit pour la version courante.
 */
export async function ensurePlaceholder(media: Media): Promise<boolean> {
  if (media.deletedAt || !hasDerivedFiles(media) || mediaPlaceholder(media)) return false
  const preview = await resolveDeliverable(media, previewRequest())
  const prisma = await usePrisma()
  const current = await prisma.media.findUnique({
    where: { id: media.id },
    select: { version: true, placeholder: true, placeholderColor: true, placeholderVersion: true },
  })
  if (!current || current.version !== media.version) return false
  if (mediaPlaceholder(current)) return true
  const storage = await useMediaStorage()
  return savePlaceholder(media, await computePlaceholder(await buffer(await storage.getStream(preview.key))))
}

/** Lot suivant des médias à reprendre, par identifiant croissant (chaque média essayé une fois par passage). */
async function nextBatch(after: string | null): Promise<Media[]> {
  const prisma = await usePrisma()
  return prisma.media.findMany({
    where: {
      deletedAt: null,
      ...(after ? { id: { gt: after } } : {}),
      // Médias à dérivés : images, vidéos et sons avec une affiche (filtrés finement par hasDerivedFiles) ; aperçu
      // absent ou calculé pour une version antérieure (la version ne fait que croître).
      AND: [
        { OR: [{ kind: 'IMAGE' }, { posterKey: { not: null } }] },
        { OR: [{ placeholderVersion: null }, { placeholderVersion: { lt: prisma.media.fields.version } }] },
      ],
    },
    orderBy: { id: 'asc' },
    take: BATCH,
  })
}

export interface PlaceholderBackfillResult {
  /** Aperçus écrits. */
  done: number
  /** Médias en échec (journalisés), retentés au démarrage suivant. */
  failed: number
}

/** Passage complet sur les médias sans aperçu valable. `pauseMs` : pause entre deux médias (tests : 0). */
export async function backfillPlaceholders(options: { pauseMs?: number } = {}): Promise<PlaceholderBackfillResult> {
  const pauseMs = options.pauseMs ?? PAUSE_MS
  const result: PlaceholderBackfillResult = { done: 0, failed: 0 }
  let after: string | null = null
  for (;;) {
    const batch = await nextBatch(after)
    for (const media of batch) {
      while (useMediaProcessing().pending > 0) await sleep(BUSY_WAIT_MS)
      try {
        if (await ensurePlaceholder(media)) result.done++
      }
      catch (error) {
        result.failed++
        log.error('media.placeholder.failed', { mediaId: media.id }, error)
      }
      if (pauseMs > 0) await sleep(pauseMs)
    }
    if (batch.length < BATCH) break
    after = batch.at(-1)!.id
  }
  return result
}

/** Nombre de médias actifs qui produisent des dérivés sans aperçu valable (journal de démarrage, diagnostic). */
export async function countMissingPlaceholders(): Promise<number> {
  const prisma = await usePrisma()
  return prisma.media.count({
    where: {
      deletedAt: null,
      AND: [
        { OR: [{ kind: 'IMAGE' }, { posterKey: { not: null } }] },
        { OR: [{ placeholderVersion: null }, { placeholderVersion: { lt: prisma.media.fields.version } }] },
      ],
    },
  })
}
