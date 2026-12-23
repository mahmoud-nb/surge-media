import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  BUILTIN_PRESETS,
  type FocalPoint,
  parseTransformation,
  TRANSFORM_MIME_TYPES,
  type TransformFormat,
  type Transformation,
} from '#shared/utils/transforms'
import { hasPosterImage } from '#shared/utils/media'
import type { Media } from '../../generated/prisma/client'
import { recordGeneration } from '../analytics/service'
import { type MediaStorage, useMediaStorage } from '../storage'
import { variantCache } from './cache'
import { mediaError } from './errors'
import { handlerFor } from './handlers'
import { imageHandler } from './handlers/image'
import type { MediaTypeHandler } from './handlers/types'
import { variantKey } from './keys'
import { recordPlaceholder } from './placeholder'
import { runProcessing, useMediaProcessing } from './processing'
import { planTransform, type TransformPlan, type TransformSource } from './transform-plan'
import { useTransformSettings } from './transform-settings'
import { log } from '../log'
import { withSpan } from '../tracing'

/**
 * Fichiers servis par /m/ : l'original, ou un dérivé (préréglage, paramètres libres) généré une fois
 * puis conservé (`MediaVariant`, clé de stockage immuable). Un dérivé est identifié par son
 * **opération effective** (transform-plan.ts) : deux demandes qui produisent la même image partagent
 * un fichier. Générations dédoublonnées par processus, bornées par la file des traitements
 * (processing.ts) ; les paramètres libres sont en plus soumis à un quota de dérivés par version et
 * au débit de nouvelles générations (garde-fous, architecture phase C § 6). L'aperçu est
 * **pré-généré** en tâche de fond après un envoi, un remplacement ou une duplication.
 *
 * Source des dérivés : l'original d'une image ; l'**image d'affiche** d'une vidéo (phase D2), traitée par
 * le gestionnaire des images. Une vidéo sans affiche n'a pas de dérivés.
 *
 * Quand l'aperçu `preview` (WebP) est rendu, l'aperçu de chargement du média (ThumbHash et couleur,
 * placeholder.ts) en est tiré dans la foulée, depuis le fichier encore en mémoire.
 */

export interface DeliverableObject {
  key: string
  mimeType: string
  size: number
  etag: string
}

/** Dérivé demandé : transformation canonique et format de sortie. */
export interface DerivedRequest {
  transformation: Transformation
  format: TransformFormat
  /** Paramètres libres : soumis au quota de dérivés par version (un préréglage ne l'est pas). */
  free: boolean
  /** Appelé juste avant une nouvelle génération libre (débit par IP) ; lève une erreur pour la refuser. */
  beforeGenerate?: () => void
}

const pendingVariants = new Map<string, Promise<DeliverableObject>>()

/** Transformations des préréglages intégrés (`preview`, `full`), analysées une fois. */
const BUILTIN_TRANSFORMATIONS = new Map(Object.entries(BUILTIN_PRESETS).map(([name, definition]) => {
  const parsed = parseTransformation(definition)
  if (!parsed.ok) throw new Error(`[surge-media] Préréglage intégré « ${name} » invalide : ${parsed.message}`)
  return [name, parsed.transformation]
}))

export function builtinPresetTransformation(name: string): Transformation | null {
  return BUILTIN_TRANSFORMATIONS.get(name) ?? null
}

/** Aperçu de l'administration et de l'API (`previewUrl`) : préréglage intégré, en WebP. */
export function previewRequest(): DerivedRequest {
  return { transformation: builtinPresetTransformation('preview')!, format: 'webp', free: false }
}

/** Ce média produit-il des dérivés (transformations, aperçu) ? Image, ou vidéo et son avec une affiche. */
export function hasDerivedFiles(media: Pick<Media, 'kind' | 'posterKey'>): boolean {
  if (hasPosterImage(media.kind)) return Boolean(media.posterKey)
  return Boolean(handlerFor(media.kind)?.transform)
}

/** Fichier source des dérivés d'un média et gestionnaire qui les produit. */
interface DerivedSource {
  key: string
  transform: NonNullable<MediaTypeHandler['transform']>
  /** Empreinte de la source, pour les ETag des dérivés. */
  tag: string
  /** Dimensions orientées, transparence, point d'intérêt. */
  source: TransformSource
}

function derivedSource(media: Media): DerivedSource | null {
  const focal = mediaFocalPoint(media)
  if (hasPosterImage(media.kind)) {
    if (!media.posterKey || !media.posterWidth || !media.posterHeight) return null
    return {
      key: media.posterKey,
      transform: imageHandler.transform!,
      tag: createHash('sha256').update(media.posterKey).digest('hex').slice(0, 24),
      // Affiche normalisée en JPEG : orientation appliquée, sans transparence.
      source: { width: media.posterWidth, height: media.posterHeight, hasAlpha: false, focal },
    }
  }
  const transform = handlerFor(media.kind)?.transform
  if (!transform || !media.width || !media.height) return null
  const metadata = media.metadata as { hasAlpha?: unknown } | null
  return {
    key: media.storageKey,
    transform,
    tag: media.checksum.slice(0, 24),
    source: { width: media.width, height: media.height, hasAlpha: metadata?.hasAlpha === true, focal },
  }
}

/** Point d'intérêt enregistré (fractions 0 à 1 de l'image orientée), ou null. */
export function mediaFocalPoint(media: Pick<Media, 'focalX' | 'focalY'>): FocalPoint | null {
  return media.focalX === null || media.focalY === null ? null : { x: media.focalX, y: media.focalY }
}

/** Source d'une transformation : dimensions orientées, transparence, point d'intérêt (image ou affiche). */
export function transformSource(media: Media): TransformSource | null {
  return derivedSource(media)?.source ?? null
}

/** Fichier à servir : l'original, ou un dérivé généré à la première demande puis conservé. */
export async function resolveDeliverable(media: Media, request: 'original' | DerivedRequest): Promise<DeliverableObject> {
  if (request === 'original') {
    return { key: media.storageKey, mimeType: media.mimeType, size: media.size, etag: media.checksum.slice(0, 32) }
  }

  const derived = derivedSource(media)
  if (!derived) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  const planned = planTransform(request.transformation, derived.source, request.format, useTransformSettings().maxDimension)
  if (!planned.ok) throw mediaError(400, 'INVALID_TRANSFORM', { detail: planned.message })
  const { plan } = planned

  // Un dérivé par version et par opération effective (« v3/size_800x533,q_80.webp ») : un
  // remplacement (du fichier ou de l'affiche) n'en réutilise aucun.
  const transformation = `v${media.version}/${plan.key}`
  const etag = `${derived.tag}-${createHash('sha256').update(plan.key).digest('hex').slice(0, 10)}`
  const cacheKey = `${media.id}:${transformation}`
  const cached = variantCache.get(cacheKey)
  if (cached) return { ...cached, etag }

  const prisma = await usePrisma()
  const existing = await prisma.mediaVariant.findUnique({
    where: { mediaId_transformation: { mediaId: media.id, transformation } },
  })
  if (existing) {
    const mimeType = TRANSFORM_MIME_TYPES[existing.format as TransformFormat] ?? 'application/octet-stream'
    const object = { key: existing.storageKey, mimeType, size: existing.size }
    variantCache.set(cacheKey, object)
    return { ...object, etag }
  }

  // Demandes simultanées du même dérivé : une seule génération par processus (garde-fous compris).
  let pending = pendingVariants.get(cacheKey)
  if (!pending) {
    pending = (async () => {
      if (request.free) {
        await assertVariantQuota(media)
        request.beforeGenerate?.()
      }
      return renderVariant(media, derived, plan, transformation, etag, isPlaceholderSource(plan, derived.source))
    })().finally(() => pendingVariants.delete(cacheKey))
    pendingVariants.set(cacheKey, pending)
  }
  const rendered = await pending
  variantCache.set(cacheKey, { key: rendered.key, mimeType: rendered.mimeType, size: rendered.size })
  return rendered
}

/** Quota de dérivés par version : au-delà, plus de nouveaux dérivés libres (les existants restent servis). */
async function assertVariantQuota(media: Media): Promise<void> {
  const { maxVariants } = useTransformSettings()
  const prisma = await usePrisma()
  const count = await prisma.mediaVariant.count({ where: { mediaId: media.id, transformation: { startsWith: `v${media.version}/` } } })
  if (count >= maxVariants) {
    throw mediaError(429, 'TRANSFORM_QUOTA', { detail: `This media version already has ${count} derived files (${maxVariants} at most): use an existing size or a preset.` })
  }
}

/**
 * Le dérivé à rendre est-il l'aperçu `preview` en WebP, source des aperçus de chargement ? Comparaison des
 * opérations effectives : une demande libre qui produit la même image (même fichier) compte aussi.
 */
function isPlaceholderSource(plan: TransformPlan, source: TransformSource): boolean {
  const preview = planTransform(builtinPresetTransformation('preview')!, source, 'webp', useTransformSettings().maxDimension)
  return preview.ok && preview.plan.key === plan.key
}

/** Calcul d'un dérivé, une fois la place obtenue dans la file. */
function transformed(derived: DerivedSource, plan: TransformPlan, storage: MediaStorage) {
  return withSpan('image.transform', { 'surgemedia.transform': plan.key }, async (span) => {
    const rendered = await derived.transform(await storage.getStream(derived.key), plan)
    span?.set({ 'surgemedia.file.type': rendered.mimeType, 'surgemedia.file.size': rendered.data.length, 'surgemedia.image.width': rendered.width, 'surgemedia.image.height': rendered.height })
    return rendered
  })
}

async function renderVariant(
  media: Media,
  derived: DerivedSource,
  plan: TransformPlan,
  transformation: string,
  etag: string,
  placeholderSource: boolean,
): Promise<DeliverableObject> {
  const storage = await useMediaStorage()
  // Le fichier source n'est ouvert qu'une fois la place obtenue dans la file.
  const rendered = await runProcessing(() => transformed(derived, plan, storage))
  const key = variantKey(media.id, media.version, transformation, rendered.extension)
  await storage.put(key, Readable.from(rendered.data), { contentType: rendered.mimeType, size: rendered.data.length })
  recordGeneration(media.projectId)

  const prisma = await usePrisma()
  try {
    await prisma.mediaVariant.create({
      data: {
        mediaId: media.id,
        transformation,
        storageKey: key,
        format: rendered.extension,
        size: rendered.data.length,
        width: rendered.width,
        height: rendered.height,
      },
    })
  }
  catch (error) {
    // Déjà enregistré par un autre processus : même fichier, même clé.
    if (!isUniqueViolation(error)) throw error
  }
  // Quelques millisecondes sur une image de 480 px ; un échec est journalisé, jamais propagé.
  if (placeholderSource) await recordPlaceholder(media, rendered.data)
  return { key, mimeType: rendered.mimeType, size: rendered.data.length, etag }
}

/** Dérivé rendu à la volée (aperçu du générateur d'adresses) : jamais enregistré. */
export interface TransientRender {
  data: Buffer
  mimeType: string
  width: number
  height: number
  /** Opération effective (`size_800x450,q_80.webp`). */
  operation: string
}

/**
 * Rend un dérivé **sans l'enregistrer** ni le compter dans le quota de dérivés de la version :
 * aperçu de l'administration (architecture phase C, CD11). Passe par la file bornée des traitements
 * (503 SERVER_BUSY) ; mêmes bornes et même opération effective que la diffusion.
 */
export async function renderTransient(media: Media, transformation: Transformation, format: TransformFormat): Promise<TransientRender> {
  const derived = derivedSource(media)
  if (!derived) throw createError({ statusCode: 400, statusMessage: 'This media item has no derived files.' })
  const planned = planTransform(transformation, derived.source, format, useTransformSettings().maxDimension)
  if (!planned.ok) throw mediaError(400, 'INVALID_TRANSFORM', { detail: planned.message })
  const storage = await useMediaStorage()
  const rendered = await runProcessing(() => transformed(derived, planned.plan, storage))
  return { data: rendered.data, mimeType: rendered.mimeType, width: rendered.width, height: rendered.height, operation: planned.plan.key }
}

/**
 * Pré-génère l'aperçu d'un média qui vient d'être envoyé, remplacé ou dupliqué, sans le faire
 * attendre à l'appelant. Ignorée quand des traitements attendent déjà (la génération se fera à la
 * première demande) ; un échec est seulement journalisé.
 */
export function pregenerateVariants(media: Media): void {
  if (!hasDerivedFiles(media) || media.deletedAt) return
  if (useMediaProcessing().pending > 0) return
  resolveDeliverable(media, previewRequest()).catch((error: unknown) => {
    if ((error as { data?: { code?: string } } | null)?.data?.code === 'SERVER_BUSY') return
    log.error('media.preview.failed', { mediaId: media.id }, error)
  })
}
