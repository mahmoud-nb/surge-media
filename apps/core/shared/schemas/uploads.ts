import { z } from 'zod'
import { CHECKSUM_PATTERN } from '../utils/media'
import { mediaMetadataSchema } from './media'

/** Nom de fichier tel qu'envoyé (nettoyé ensuite, `sanitizeFilename`) et taille annoncés à l'ouverture d'un envoi reprenable. */
export const uploadFileSchema = z.object({
  filename: z.string().min(1).max(1024),
  size: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  checksum: z.string().trim().toLowerCase().regex(CHECKSUM_PATTERN).optional(),
})

/**
 * POST /api/admin/uploads?project= : ouvre un envoi reprenable (.claude/architecture-resumable-uploads.md). `mediaId` :
 * remplace le fichier de ce média, dont les autres champs ne changent pas.
 */
export const uploadOpenSchema = uploadFileSchema.extend({
  /** `File.lastModified` (ms) : reconnaître le fichier choisi à nouveau après un rechargement de la page. */
  lastModified: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
  mediaId: z.string().trim().min(1).max(64).optional(),
  ...mediaMetadataSchema.pick({ title: true, altText: true, visibility: true, folderId: true }).shape,
})
export type UploadOpenInput = z.input<typeof uploadOpenSchema>
