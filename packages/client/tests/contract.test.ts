import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'
import type {
  apiFolderSchema,
  apiMediaListSchema,
  apiMediaProcessingSchema,
  apiHlsStreamSchema,
  apiMediaSourceSchema,
  apiMediaStreamingSchema,
  apiMeSchema,
  apiStreamVariantSchema,
  apiPosterSchema,
  apiTagRefSchema,
  apiTagSchema,
  apiTextTrackSchema,
  apiUploadRulesSchema,
} from '../../../apps/core/shared/schemas/api'
import { apiMediaSchema, apiPresetSchema, apiProjectSchema } from '../../../apps/core/shared/schemas/api'
import type {
  mediaCreatedEventSchema,
  mediaDeletedEventSchema,
  mediaProcessingCompletedEventSchema,
  mediaProcessingFailedEventSchema,
  mediaRestoredEventSchema,
  mediaTrashedEventSchema,
  mediaUpdatedEventSchema,
  webhookActorSchema,
  webhookDeletedMediaSchema,
  webhookMediaSchema,
  webhookTestEventSchema,
} from '../../../apps/core/shared/schemas/webhook-events'
import { API_ERRORS } from '../../../apps/core/shared/utils/api'
import type { OperationsAlertCode, OpsEventType } from '../../../apps/core/shared/utils/ops-alerts'
import type { MediaChangeField, WebhookEventType } from '../../../apps/core/shared/utils/webhooks'
import { ACCEPTED_MEDIA_TYPES, CONVERTED_AUDIO_TYPES, CONVERTED_MIME_TYPES, CONVERTED_VIDEO_TYPES, mediaKindForMime, possibleMimeTypes } from '../../../apps/core/shared/utils/media'
import { CLIENT_MESSAGES } from '../src/i18n'
import type { Folder, HlsStream, Me, Media, MediaList, MediaProcessing, MediaSource, MediaStreaming, Poster, Preset, Project, StreamVariant, Tag, TagRef, TextTrack, UploadRules, UploadTypeRule } from '../src/types'
import { possibleTypes, UPLOAD_FILE_TYPES } from '../src/upload/file-types'
import type {
  MediaCreatedEvent,
  MediaDeletedEvent,
  MediaProcessingCompletedEvent,
  MediaProcessingFailedEvent,
  MediaRestoredEvent,
  MediaTrashedEvent,
  MediaUpdatedEvent,
  OpsAlertCode,
  SurgeOpsEvent,
  SurgeWebhookEventType,
  WebhookActor,
  WebhookDeletedMedia,
  WebhookMedia,
  WebhookMediaChange,
  WebhookTestEvent,
} from '../src/webhooks'
import { audioMedia, imageMedia, presets, privateImage, project, videoMedia } from './fixtures'

/**
 * Contrat avec le serveur : les types écrits à la main du client ont les mêmes champs que les schémas
 * zod de l'API v1 (apps/core/shared/schemas/api.ts) et leur sont assignables ; les exemples des tests
 * passent ces schémas. Un champ ajouté au serveur fait échouer `pnpm typecheck` du client.
 */

type Input<T extends z.ZodType> = z.input<T>

describe('types du client = schémas de l\'API', () => {
  it('mêmes champs, types compatibles', () => {
    expectTypeOf<keyof Media>().toEqualTypeOf<keyof Input<typeof apiMediaSchema>>()
    expectTypeOf<Media>().toExtend<Input<typeof apiMediaSchema>>()
    expectTypeOf<keyof MediaSource>().toEqualTypeOf<keyof Input<typeof apiMediaSourceSchema>>()
    expectTypeOf<MediaSource>().toExtend<Input<typeof apiMediaSourceSchema>>()
    expectTypeOf<keyof MediaStreaming>().toEqualTypeOf<keyof Input<typeof apiMediaStreamingSchema>>()
    expectTypeOf<MediaStreaming>().toExtend<Input<typeof apiMediaStreamingSchema>>()
    expectTypeOf<keyof HlsStream>().toEqualTypeOf<keyof Input<typeof apiHlsStreamSchema>>()
    expectTypeOf<HlsStream>().toExtend<Input<typeof apiHlsStreamSchema>>()
    expectTypeOf<keyof StreamVariant>().toEqualTypeOf<keyof Input<typeof apiStreamVariantSchema>>()
    expectTypeOf<StreamVariant>().toExtend<Input<typeof apiStreamVariantSchema>>()
    expectTypeOf<keyof MediaProcessing>().toEqualTypeOf<keyof Input<typeof apiMediaProcessingSchema>>()
    expectTypeOf<MediaProcessing>().toExtend<Input<typeof apiMediaProcessingSchema>>()
    expectTypeOf<keyof TextTrack>().toEqualTypeOf<keyof Input<typeof apiTextTrackSchema>>()
    expectTypeOf<TextTrack>().toExtend<Input<typeof apiTextTrackSchema>>()
    expectTypeOf<keyof Poster>().toEqualTypeOf<keyof Input<typeof apiPosterSchema>>()
    expectTypeOf<Poster>().toExtend<Input<typeof apiPosterSchema>>()
    expectTypeOf<keyof Project>().toEqualTypeOf<keyof Input<typeof apiProjectSchema>>()
    expectTypeOf<Project>().toExtend<Input<typeof apiProjectSchema>>()
    expectTypeOf<keyof Preset>().toEqualTypeOf<keyof Input<typeof apiPresetSchema>>()
    expectTypeOf<Preset>().toExtend<Input<typeof apiPresetSchema>>()
    expectTypeOf<keyof Me>().toEqualTypeOf<keyof Input<typeof apiMeSchema>>()
    expectTypeOf<Me>().toExtend<Input<typeof apiMeSchema>>()
    expectTypeOf<keyof Folder>().toEqualTypeOf<keyof Input<typeof apiFolderSchema>>()
    expectTypeOf<Folder>().toExtend<Input<typeof apiFolderSchema>>()
    expectTypeOf<keyof MediaList>().toEqualTypeOf<keyof Input<typeof apiMediaListSchema>>()
    expectTypeOf<keyof TagRef>().toEqualTypeOf<keyof Input<typeof apiTagRefSchema>>()
    expectTypeOf<TagRef>().toExtend<Input<typeof apiTagRefSchema>>()
    expectTypeOf<keyof Tag>().toEqualTypeOf<keyof Input<typeof apiTagSchema>>()
    expectTypeOf<Tag>().toExtend<Input<typeof apiTagSchema>>()
    expectTypeOf<keyof UploadRules>().toEqualTypeOf<keyof Input<typeof apiUploadRulesSchema>>()
    expectTypeOf<UploadRules>().toExtend<Input<typeof apiUploadRulesSchema>>()
    expectTypeOf<keyof UploadTypeRule>().toEqualTypeOf<keyof Input<typeof apiUploadRulesSchema>['types'][number]>()
  })

  it('webhooks : types des messages = schémas des corps envoyés par le serveur (section webhooks de l\'OpenAPI)', () => {
    expectTypeOf<SurgeWebhookEventType>().toEqualTypeOf<WebhookEventType>()
    expectTypeOf<WebhookMediaChange>().toEqualTypeOf<MediaChangeField>()
    expectTypeOf<WebhookActor>().toEqualTypeOf<Input<typeof webhookActorSchema>>()
    expectTypeOf<keyof WebhookMedia>().toEqualTypeOf<keyof Input<typeof webhookMediaSchema>>()
    expectTypeOf<WebhookMedia>().toExtend<Input<typeof webhookMediaSchema>>()
    expectTypeOf<keyof WebhookDeletedMedia>().toEqualTypeOf<keyof Input<typeof webhookDeletedMediaSchema>>()
    expectTypeOf<WebhookDeletedMedia>().toExtend<Input<typeof webhookDeletedMediaSchema>>()
    expectTypeOf<MediaCreatedEvent>().toExtend<Input<typeof mediaCreatedEventSchema>>()
    expectTypeOf<keyof MediaCreatedEvent['data']>().toEqualTypeOf<keyof Input<typeof mediaCreatedEventSchema>['data']>()
    expectTypeOf<MediaUpdatedEvent>().toExtend<Input<typeof mediaUpdatedEventSchema>>()
    expectTypeOf<keyof MediaUpdatedEvent['data']>().toEqualTypeOf<keyof Input<typeof mediaUpdatedEventSchema>['data']>()
    expectTypeOf<MediaTrashedEvent>().toExtend<Input<typeof mediaTrashedEventSchema>>()
    expectTypeOf<MediaRestoredEvent>().toExtend<Input<typeof mediaRestoredEventSchema>>()
    expectTypeOf<MediaDeletedEvent>().toExtend<Input<typeof mediaDeletedEventSchema>>()
    expectTypeOf<keyof MediaDeletedEvent['data']>().toEqualTypeOf<keyof Input<typeof mediaDeletedEventSchema>['data']>()
    expectTypeOf<MediaProcessingCompletedEvent>().toExtend<Input<typeof mediaProcessingCompletedEventSchema>>()
    expectTypeOf<MediaProcessingFailedEvent>().toExtend<Input<typeof mediaProcessingFailedEventSchema>>()
    expectTypeOf<keyof MediaProcessingFailedEvent['data']>().toEqualTypeOf<keyof Input<typeof mediaProcessingFailedEventSchema>['data']>()
    expectTypeOf<WebhookTestEvent>().toExtend<Input<typeof webhookTestEventSchema>>()
    expectTypeOf<keyof WebhookTestEvent['data']>().toEqualTypeOf<keyof Input<typeof webhookTestEventSchema>['data']>()
  })

  it('webhook d\'exploitation : codes et types = ceux du serveur', () => {
    expectTypeOf<OpsAlertCode>().toEqualTypeOf<OperationsAlertCode>()
    expectTypeOf<SurgeOpsEvent['type']>().toEqualTypeOf<OpsEventType>()
  })

  it('types de fichiers du client = ceux que le serveur sait recevoir (extension, genre, format converti)', () => {
    const server: Record<string, string> = { ...CONVERTED_VIDEO_TYPES, ...CONVERTED_AUDIO_TYPES }
    for (const types of Object.values(ACCEPTED_MEDIA_TYPES)) Object.assign(server, types)
    expect(Object.fromEntries(Object.entries(UPLOAD_FILE_TYPES).map(([type, entry]) => [type, entry.extension]))).toEqual(server)
    for (const [type, entry] of Object.entries(UPLOAD_FILE_TYPES)) {
      expect(entry.kind, type).toBe(mediaKindForMime(type)?.toLowerCase())
      expect(entry.converted, type).toBe(CONVERTED_MIME_TYPES.includes(type))
    }
  })

  it('reclassement après l\'analyse : mêmes types possibles que le serveur (MP4, WebM, MKV sans image, Ogg Theora, FLAC après ID3)', () => {
    for (const type of Object.keys(UPLOAD_FILE_TYPES)) expect(possibleTypes(type), type).toEqual(possibleMimeTypes(type))
  })

  it('les exemples passent les schémas du serveur', () => {
    for (const media of [imageMedia, privateImage, videoMedia, audioMedia]) expect(apiMediaSchema.parse(media)).toBeTruthy()
    expect(apiProjectSchema.parse(project)).toBeTruthy()
    for (const preset of presets) expect(apiPresetSchema.parse(preset)).toBeTruthy()
  })

  it('un message traduit pour chaque code d\'erreur du catalogue, dans chaque langue', () => {
    for (const messages of Object.values(CLIENT_MESSAGES)) {
      for (const code of Object.keys(API_ERRORS)) expect(messages.errors, code).toHaveProperty(code)
    }
  })
})
