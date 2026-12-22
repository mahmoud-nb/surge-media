import { readDatabaseEnv } from '#shared/database'
import { purgeBounds } from '#shared/utils/analytics'
import { forgetTopMedia } from './read'
import { useAnalytics } from './service'
import { buildClearLastServedStatement } from './sql'

export type AnalyticsPurge = { all: true } | { all: false, beforeDay: number }

/**
 * Effacement des statistiques (Réglages › Statistiques, `surge-media stats purge`) : tout, ou ce qui précède un jour.
 * « Tout » oublie aussi la dernière diffusion des médias et les compteurs de ce processus pas encore écrits ; les
 * autres processus écrivent encore au plus une minute de compteurs. → lignes supprimées.
 */
export async function purgeAnalytics(purge: AnalyticsPurge): Promise<number> {
  const deleted = await deleteCounters(purge)
  forgetTopMedia()
  return deleted
}

async function deleteCounters(purge: AnalyticsPurge): Promise<number> {
  const prisma = await usePrisma()
  if (purge.all) {
    useAnalytics()?.collector.drain()
    const clear = buildClearLastServedStatement(readDatabaseEnv().provider)
    const [space, media, breakdown, api] = await prisma.$transaction([
      prisma.spaceUsage.deleteMany(),
      prisma.mediaUsage.deleteMany(),
      prisma.usageBreakdown.deleteMany(),
      prisma.apiUsage.deleteMany(),
      // SQL direct : `updateMany` réécrirait `updatedAt` (et donc l'ETag) de chaque média servi.
      prisma.$executeRawUnsafe(clear.sql),
    ])
    return space.count + media.count + breakdown.count + api.count
  }
  const { day, hour, month } = purgeBounds(purge.beforeDay)
  const where = {
    OR: [
      { bucket: 'hour', period: { lt: hour } },
      { bucket: 'day', period: { lt: day } },
      { bucket: 'month', period: { lt: month } },
    ],
  }
  const [space, media, breakdown, api] = await prisma.$transaction([
    prisma.spaceUsage.deleteMany({ where }),
    prisma.mediaUsage.deleteMany({ where }),
    prisma.usageBreakdown.deleteMany({ where }),
    prisma.apiUsage.deleteMany({ where }),
  ])
  return space.count + media.count + breakdown.count + api.count
}
