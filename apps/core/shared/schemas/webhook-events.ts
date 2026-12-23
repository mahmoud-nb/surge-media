import { z } from 'zod'
import { VIDEO_JOB_ERROR_CODES } from '../utils/video-processing'
import { MEDIA_CHANGE_FIELDS, MEDIA_CREATED_ORIGINS, MEDIA_DELETED_REASONS, type WebhookEventType } from '../utils/webhooks'
import { API_MEDIA_KINDS, apiMediaSchema, apiPosterSchema, apiTextTrackSchema, doc } from './api'

/**
 * Corps des webhooks (.claude/architecture-webhooks.md § 5, WH3 à WH7) : `{ type, timestamp, data }`, un schéma par type
 * d'événement. Servent à la section `webhooks` de la spécification OpenAPI (server/lib/api/openapi.ts) et aux tests de
 * contrat : les corps produits par server/lib/webhooks/payload.ts les respectent (tests/webhooks.test.ts) et les types
 * de `@surge-media/client` leur correspondent (packages/client/tests/contract.test.ts).
 */

const isoDate = z.iso.datetime({ offset: true })

export const webhookActorSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user'),
    id: z.string().meta(doc('Identifiant opaque de la personne (administration).', 'Opaque id of the person (administration).')),
  }),
  z.object({
    type: z.literal('credential'),
    id: z.string().meta(doc('Identifiant de la clé, du jeton personnel ou de la clé qui a émis le jeton délégué.', 'Id of the key, of the personal token, or of the key that issued the delegated token.')),
    subject: z.string().optional().meta(doc('Sujet du jeton délégué (`subject` donné à son émission), s\'il y en a un.', 'Subject of the delegated token (`subject` given when it was issued), if any.')),
  }),
  z.object({ type: z.literal('system') }),
]).meta(doc(
  'Auteur de l\'événement : personne de l\'administration (`user`), identifiant d\'API (`credential`) ou serveur lui-même (`system` : traitement vidéo, ligne de commande, purge). Permet à une application d\'ignorer ses propres écritures et d\'éviter les boucles.',
  'Author of the event: person in the administration (`user`), API credential (`credential`) or the server itself (`system`: video and audio processing, command line, purge). Lets an application ignore its own writes and avoid loops.',
))

const nullableUrl = (fr: string, en: string) => z.url().nullable().meta(doc(fr, en))

/** Objet média d'un message : celui de l'API v1 vu par une clé secrète, sans aucun lien signé. */
export const webhookMediaSchema = apiMediaSchema.extend({
  url: nullableUrl(
    'URL absolue du fichier original pour un média public ; `null` pour un média privé (un message ne contient aucun lien signé : relisez le média par l\'API pour en obtenir).',
    'Absolute URL of the original file for a public media item; `null` for a private media item (a message carries no signed link: read the media item through the API to get one).',
  ),
  poster: apiPosterSchema.extend({
    url: nullableUrl('URL de l\'affiche entière ; `null` pour un média privé.', 'URL of the whole poster image; `null` for a private media item.'),
  }).nullable().meta(doc('Image d\'affiche d\'une vidéo ou pochette d\'un son ; null sans affiche.', 'Poster image of a video or cover art of an audio file; null without a poster.')),
  textTracks: z.array(apiTextTrackSchema.extend({
    url: nullableUrl('URL du fichier WebVTT ; `null` pour un média privé.', 'URL of the WebVTT file; `null` for a private media item.'),
  })).meta(doc('Pistes de texte d\'une vidéo ou d\'un son ; vide pour une image.', 'Text tracks of a video or audio file; empty for an image.')),
}).meta(doc(
  'Média tel que l\'API v1 le renvoie à une clé secrète, à une différence près : **aucun lien signé**. Pour un média privé, `url`, `sources`, `streaming`, `previewUrl`, `urlTemplate`, `poster.url`, `textTracks[].url` et `urlExpiresAt` sont vides ; relisez le média par l\'API pour obtenir des liens.',
  'Media item as API v1 returns it to a secret key, with one difference: **no signed links**. For a private media item, `url`, `sources`, `streaming`, `previewUrl`, `urlTemplate`, `poster.url`, `textTracks[].url` and `urlExpiresAt` are empty; read the media item through the API to get links.',
))

/** Objet réduit d'un média qui a quitté le projet (`media.deleted`). */
export const webhookDeletedMediaSchema = z.object({
  id: z.string(),
  kind: z.enum(API_MEDIA_KINDS),
  version: z.number().int(),
  sourceRef: z.string().nullable().meta(doc('Référence d\'origine d\'un média importé ; null sinon.', 'Source reference of an imported media item; null otherwise.')),
  deletedAt: isoDate.meta(doc('Date de la suppression ou du départ du projet.', 'Date of the deletion or of the move out of the project.')),
}).meta(doc('Média qui a quitté le projet : identifiant et quelques champs seulement.', 'Media item that left the project: id and a few fields only.'))

const projectId = z.string().meta(doc('Projet concerné.', 'Project concerned.'))
const mediaData = { projectId, actor: webhookActorSchema, media: webhookMediaSchema }

function webhookEvent<T extends string, D extends z.ZodRawShape>(type: T, data: D, fr: string, en: string) {
  return z.object({
    type: z.literal(type).meta(doc('Type de l\'événement.', 'Event type.')),
    timestamp: isoDate.meta(doc('Date de l\'événement (ISO 8601, UTC), identique d\'un essai à l\'autre.', 'Date of the event (ISO 8601, UTC), the same on every attempt.')),
    data: z.object(data),
  }).meta(doc(fr, en))
}

export const mediaCreatedEventSchema = webhookEvent('media.created', {
  ...mediaData,
  origin: z.enum(MEDIA_CREATED_ORIGINS).meta(doc(
    'Origine : `upload` (envoi, par l\'administration, l\'API ou un import), `duplicate` (copie d\'un autre média), `move` (média arrivé d\'un autre projet).',
    'Origin: `upload` (upload, through the administration, the API or an import), `duplicate` (copy of another media item), `move` (media item moved in from another project).',
  )),
}, 'Nouveau média dans le projet.', 'New media item in the project.')

export const mediaUpdatedEventSchema = webhookEvent('media.updated', {
  ...mediaData,
  changes: z.array(z.enum(MEDIA_CHANGE_FIELDS)).meta(doc(
    'Ce qui a changé : `file` (fichier remplacé ou réécrit par le traitement), `poster`, `focalPoint`, `visibility`, `folder`, `tags`, `title`, `altText`, `tracks` (pistes de texte). D\'autres valeurs pourront s\'ajouter.',
    'What changed: `file` (file replaced or rewritten by processing), `poster`, `focalPoint`, `visibility`, `folder`, `tags`, `title`, `altText`, `tracks` (text tracks). More values may be added.',
  )),
}, 'Média modifié : un seul message par modification, avec la liste des champs changés.', 'Media item updated: one message per change, with the list of changed fields.')

export const mediaTrashedEventSchema = webhookEvent('media.trashed', mediaData, 'Média mis à la corbeille : il n\'est plus servi, mais peut être restauré.', 'Media item moved to the trash: no longer served, but can be restored.')

export const mediaRestoredEventSchema = webhookEvent('media.restored', mediaData, 'Média sorti de la corbeille.', 'Media item restored from the trash.')

export const mediaDeletedEventSchema = webhookEvent('media.deleted', {
  projectId,
  actor: webhookActorSchema,
  reason: z.enum(MEDIA_DELETED_REASONS).meta(doc(
    'Raison : `purged` (supprimé définitivement, ou purgé de la corbeille), `moved` (déplacé vers un autre projet, qui reçoit `media.created`).',
    'Reason: `purged` (deleted for good, or purged from the trash), `moved` (moved to another project, which receives `media.created`).',
  )),
  media: webhookDeletedMediaSchema,
}, 'Média qui a quitté le projet.', 'Media item that left the project.')

export const mediaProcessingCompletedEventSchema = webhookEvent('media.processing.completed', mediaData, 'Traitement d\'une vidéo ou d\'un son terminé : rendus, affiche et streaming sont prêts (`media.sources`, `media.streaming`). Jamais envoyé pour un son qui n\'a besoin d\'aucun rendu.', 'Processing of a video or audio file finished: renditions, poster and streaming are ready (`media.sources`, `media.streaming`). Never sent for an audio file that needs no rendition.')

export const mediaProcessingFailedEventSchema = webhookEvent('media.processing.failed', {
  ...mediaData,
  error: z.object({
    code: z.enum(VIDEO_JOB_ERROR_CODES).meta(doc('Code de l\'échec (`media.processing.error`). D\'autres codes pourront s\'ajouter.', 'Failure code (`media.processing.error`). More codes may be added.')),
    detail: z.string().nullable().meta(doc('Détail technique, en anglais.', 'Technical detail, in English.')),
  }),
}, 'Traitement d\'une vidéo ou d\'un son en échec définitif.', 'Processing of a video or audio file failed for good.')

export const webhookTestEventSchema = webhookEvent('webhook.test', {
  projectId,
  endpointId: z.string().meta(doc('Destination visée par le test.', 'Endpoint targeted by the test.')),
  actor: webhookActorSchema,
}, 'Message d\'essai envoyé depuis l\'administration (« Envoyer un test ») ; jamais envoyé autrement.', 'Test message sent from the administration (“Send a test”); never sent otherwise.')

/** Schéma de chaque type d'événement, dans l'ordre du catalogue (`WEBHOOK_EVENT_TYPES`). */
export const WEBHOOK_EVENT_SCHEMAS = {
  'media.created': mediaCreatedEventSchema,
  'media.updated': mediaUpdatedEventSchema,
  'media.trashed': mediaTrashedEventSchema,
  'media.restored': mediaRestoredEventSchema,
  'media.deleted': mediaDeletedEventSchema,
  'media.processing.completed': mediaProcessingCompletedEventSchema,
  'media.processing.failed': mediaProcessingFailedEventSchema,
  'webhook.test': webhookTestEventSchema,
} as const satisfies Record<WebhookEventType, z.ZodType>

export const webhookEventSchema = z.discriminatedUnion('type', [
  mediaCreatedEventSchema,
  mediaUpdatedEventSchema,
  mediaTrashedEventSchema,
  mediaRestoredEventSchema,
  mediaDeletedEventSchema,
  mediaProcessingCompletedEventSchema,
  mediaProcessingFailedEventSchema,
  webhookTestEventSchema,
])
export type WebhookEventPayload = z.input<(typeof WEBHOOK_EVENT_SCHEMAS)[keyof typeof WEBHOOK_EVENT_SCHEMAS]>
