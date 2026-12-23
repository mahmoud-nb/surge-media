import sharp from 'sharp'
import { rgbaToThumbHash, thumbHashToAverageRGBA } from 'thumbhash'
import type { Media } from '../../generated/prisma/client'
import { spaceFor, type Space } from '../../utils/access'
import { bumpRevision, revisionScope } from '../cache/revisions'
import { invalidateMedia } from './cache'
import { log } from '../log'

/**
 * Aperçus pendant le chargement (.claude/architecture-integrations.md § 7, IN13 et IN14) : une **ThumbHash**
 * (une vingtaine d'octets, image floue de 32 px au plus une fois décodée) et une **couleur moyenne** par média,
 * tirées du dérivé `preview` (480 px au plus, WebP) au moment où il est rendu : l'original, qui peut faire
 * 50 Mpx, n'est jamais décodé une seconde fois. Vidéos et sons : leur `preview` vient de l'affiche ou de la
 * pochette, sans cas particulier.
 *
 * Validité par version : l'aperçu n'est servi que si `placeholderVersion = version`. Un remplacement, une
 * nouvelle affiche, un fichier réécrit par le traitement des vidéos ou un nouveau point d'intérêt l'invalident
 * donc sans toucher aux écritures qui incrémentent la version ; le `preview` de la nouvelle version le recalcule.
 */

/** Côté maximal de l'image donnée à l'encodeur ThumbHash (100 px au plus). */
const ENCODER_MAX_SIZE = 100
/** Plafond de pixels décodés : l'entrée est un dérivé `preview` (480 × 480 au plus), large marge. */
const MAX_INPUT_PIXELS = 4_000_000
/** Moyenne alpha sous laquelle l'image est tenue pour transparente : aucune couleur de fond (logo, détourage). */
const OPAQUE_ALPHA = 0.99
/** Regroupement des incréments de révision (envoi en masse, reprise) : une écriture par espace et par seconde. */
const REVISION_DELAY_MS = 1000

export interface MediaPlaceholder {
  /** ThumbHash en base64. */
  thumbhash: string
  /** Couleur moyenne `rrggbb` ; null quand l'image a de la transparence. */
  color: string | null
}

/** Aperçu valable d'un média (calculé pour sa version courante), ou null. */
export function mediaPlaceholder(media: Pick<Media, 'version' | 'placeholder' | 'placeholderColor' | 'placeholderVersion'>): MediaPlaceholder | null {
  if (!media.placeholder || media.placeholderVersion !== media.version) return null
  return { thumbhash: media.placeholder, color: media.placeholderColor }
}

function hexChannel(value: number): string {
  return Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0')
}

/** Calcule l'aperçu d'une image encodée (le dérivé `preview`) : réduction à 100 px au plus, puis ThumbHash. */
export async function computePlaceholder(image: Buffer): Promise<MediaPlaceholder> {
  const { data, info } = await sharp(image, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize({ width: ENCODER_MAX_SIZE, height: ENCODER_MAX_SIZE, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const hash = rgbaToThumbHash(info.width, info.height, data)
  const { r, g, b, a } = thumbHashToAverageRGBA(hash)
  return {
    thumbhash: Buffer.from(hash).toString('base64'),
    color: a < OPAQUE_ALPHA ? null : `${hexChannel(r)}${hexChannel(g)}${hexChannel(b)}`,
  }
}

/**
 * Enregistre l'aperçu calculé pour une version du média. Rien n'est écrit si la version a changé entre-temps
 * (aperçu déjà obsolète). La date de modification du média est conservée : un aperçu n'est pas une
 * modification de l'utilisateur (la reprise ne doit pas dater tous les médias du jour de la mise à jour). Une
 * écriture concurrente (même ligne, autre champ) est détectée par cette date et l'enregistrement retenté.
 * Renvoie true si l'aperçu a été écrit.
 */
export async function savePlaceholder(media: Pick<Media, 'id' | 'version' | 'projectId'>, placeholder: MediaPlaceholder): Promise<boolean> {
  const prisma = await usePrisma()
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await prisma.media.findUnique({ where: { id: media.id }, select: { version: true, updatedAt: true } })
    if (!current || current.version !== media.version) return false
    const { count } = await prisma.media.updateMany({
      where: { id: media.id, version: media.version, updatedAt: current.updatedAt },
      data: {
        placeholder: placeholder.thumbhash,
        placeholderColor: placeholder.color,
        placeholderVersion: media.version,
        updatedAt: current.updatedAt,
      },
    })
    if (count === 1) {
      invalidateMedia(media.id)
      scheduleRevisionBump(spaceFor(media.projectId))
      return true
    }
  }
  return false
}

/**
 * Calcule et enregistre l'aperçu d'un `preview` qui vient d'être rendu. Ne lève jamais : un échec est
 * journalisé (la reprise retentera au prochain démarrage), jamais propagé à la diffusion.
 */
export async function recordPlaceholder(media: Pick<Media, 'id' | 'version' | 'projectId'>, preview: Buffer): Promise<boolean> {
  try {
    return await savePlaceholder(media, await computePlaceholder(preview))
  }
  catch (error) {
    log.error('media.placeholder.failed', { mediaId: media.id }, error)
    return false
  }
}

// ─── Révisions regroupées ────────────────────────────────────────────────────

const pendingSpaces = new Map<string, Space>()
let revisionTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Les listes de l'API changent d'ETag quand un aperçu apparaît : révision de l'espace incrémentée, au plus une
 * fois par seconde et par espace (un envoi de 500 images n'écrit pas 500 fois la même ligne).
 */
function scheduleRevisionBump(space: Space): void {
  pendingSpaces.set(revisionScope(space), space)
  if (revisionTimer) return
  revisionTimer = setTimeout(() => void flushPlaceholderRevisions(), REVISION_DELAY_MS)
  revisionTimer.unref?.()
}

/** Écrit tout de suite les incréments de révision en attente (fin du délai ; tests). */
export async function flushPlaceholderRevisions(): Promise<void> {
  if (revisionTimer) clearTimeout(revisionTimer)
  revisionTimer = null
  const spaces = [...pendingSpaces.values()]
  pendingSpaces.clear()
  if (spaces.length) await bumpRevision(...spaces)
}
