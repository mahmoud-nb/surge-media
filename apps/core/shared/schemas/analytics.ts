import { z } from 'zod'
import { ANALYTICS_PERIODS, API_USAGE_PERIODS, parseDayIso, TOP_MEDIA_SORTS } from '../utils/analytics'

/** PUT /api/admin/settings/analytics : réglages de l'administration (les variables l'emportent). */
export const analyticsPreferencesSchema = z.object({
  referrers: z.boolean('validation.required'),
  /** Signal des composants (vues, lectures) accepté ; absent : inchangé. */
  componentSignal: z.boolean('validation.required').optional(),
})

/** DELETE /api/admin/stats?before=AAAA-MM-JJ | ?all=true : effacement des statistiques (mode sudo). */
export const analyticsPurgeQuerySchema = z
  .object({
    before: z.string().optional().refine(value => value === undefined || parseDayIso(value) !== null, 'validation.date'),
    all: z.enum(['true', 'false']).optional(),
  })
  .refine(value => (value.all === 'true') !== (value.before !== undefined), 'validation.required')

const statsSpaceSchema = z.string().trim().min(1).max(64).regex(/^[\w-]+$/).catch('all')

/** GET /api/admin/stats, /stats/media, /stats/breakdown/:dimension : espace (`all`, `library` ou projet) et période. */
export const statsQuerySchema = z.object({
  space: statsSpaceSchema.default('all'),
  period: z.enum(ANALYTICS_PERIODS).catch('30d').default('30d'),
})

export const statsMediaQuerySchema = statsQuerySchema.extend({
  sort: z.enum(TOP_MEDIA_SORTS).catch('requests').default('requests'),
})

/** GET /api/admin/stats/recent?ids=a,b : 100 médias au plus. */
export const statsRecentQuerySchema = z.object({
  ids: z.string().max(4000).transform(value => [...new Set(value.split(',').map(id => id.trim()).filter(Boolean))].slice(0, 100)),
})

/** GET /api/admin/stats/api?credential=<id>&period=24h|7d|30d|90d : utilisation de l'API par une clé ou un jeton (AN-2). */
export const apiUsageQuerySchema = z.object({
  credential: z.string().trim().regex(/^[a-z0-9]{8,64}$/i),
  period: z.enum(API_USAGE_PERIODS).catch('7d').default('7d'),
})
