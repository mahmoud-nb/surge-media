import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StatsRange } from '../server/lib/analytics/read'
import { forgetTopMedia, readTopMedia } from '../server/lib/analytics/read'

interface Row { mediaId: string, space: string, bucket: string, period: number, requests: number, bytes: number }
interface GroupBy { by: (keyof Row)[], where: { mediaId?: { in: string[] }, space?: { in: string[] } }, _sum: Record<string, true>, take?: number, skip?: number }

const RANGE: StatsRange = { interval: 'day', keys: [], days: { from: 20261201, to: 20261230 }, months: null }
const row = (mediaId: string, period: number, requests: number, bucket = 'day', space = 'library'): Row => ({ mediaId, space, bucket, period, requests, bytes: requests * 10 })

/** Base en mémoire : le rang (`take`) ne lit que la période ; le détail lit toutes les lignes des médias demandés. */
function database(rows: Row[], delayMs = 0) {
  return vi.fn(async ({ by, where, _sum, take, skip = 0 }: GroupBy) => {
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs))
    const kept = rows.filter(item => (!where.mediaId || where.mediaId.in.includes(item.mediaId)) && (!where.space || where.space.in.includes(item.space))
      && (take === undefined || (item.bucket === 'day' && item.period >= RANGE.days.from && item.period <= RANGE.days.to)))
    const groups = new Map<string, Record<string, unknown>>()
    for (const item of kept) {
      const key = by.map(name => item[name]).join('|')
      const group = groups.get(key) ?? { ...Object.fromEntries(by.map(name => [name, item[name]])), _sum: {} }
      const sums = group._sum as Record<string, bigint>
      for (const name of ['requests', 'bytes'] as const) if (_sum[name]) sums[name] = (sums[name] ?? 0n) + BigInt(item[name])
      groups.set(key, group)
    }
    const list = [...groups.values()] as { _sum: Record<string, bigint> }[]
    return take === undefined ? list : list.sort((a, b) => Number(b._sum.requests! - a._sum.requests!)).slice(skip, skip + take)
  })
}

describe('médias les plus servis', () => {
  beforeEach(() => forgetTopMedia())
  afterEach(() => vi.unstubAllGlobals())

  const use = (groupBy: ReturnType<typeof database>) => vi.stubGlobal('usePrisma', async () => ({ mediaUsage: { groupBy } }))

  it('rang d\'abord, puis tous les compteurs des seuls médias retenus, dans la période', async () => {
    const groupBy = database([row('a', 20261205, 5), row('b', 20261206, 7), row('b', 20261207, 2), row('b', 20261130, 100), row('b', 202611, 100, 'month'), row('c', 20261205, 1)])
    use(groupBy)
    const top = await readTopMedia(null, RANGE, 'requests', 2)
    expect(top.map(({ mediaId, requests, bytes }) => ({ mediaId, requests, bytes }))).toEqual([{ mediaId: 'b', requests: 9, bytes: 90 }, { mediaId: 'a', requests: 5, bytes: 50 }])
    expect(groupBy).toHaveBeenCalledTimes(2)
    expect(groupBy.mock.calls[0]![0]._sum).toEqual({ requests: true })
    expect(groupBy.mock.calls[1]![0].where.mediaId).toEqual({ in: ['b', 'a'] })
  })

  it('demandes simultanées : un seul calcul, gardé en proportion de sa durée', async () => {
    const groupBy = database([row('a', 20261205, 5)], 20)
    use(groupBy)
    const results = await Promise.all(Array.from({ length: 10 }, () => readTopMedia(null, RANGE, 'requests')))
    expect(new Set(results).size).toBe(1)
    await readTopMedia(null, RANGE, 'requests')
    expect(groupBy).toHaveBeenCalledTimes(2)
    // Autre espace, autre tri ou autre page : autre classement.
    await readTopMedia(['library'], RANGE, 'requests')
    await readTopMedia(null, RANGE, 'requests', 50, 50)
    expect(groupBy.mock.calls.length).toBeGreaterThan(3)
  })

  it('statistiques effacées pendant un calcul : le résultat périmé n\'est pas gardé', async () => {
    const rows = [row('a', 20261205, 5)]
    use(database(rows, 20))
    const before = readTopMedia(null, RANGE, 'requests')
    rows.length = 0
    forgetTopMedia()
    await before
    expect(await readTopMedia(null, RANGE, 'requests')).toEqual([])
  })

  it('échec de la base : rien n\'est gardé, la demande suivante recalcule', async () => {
    const groupBy = vi.fn().mockRejectedValueOnce(new Error('base occupée')).mockResolvedValue([])
    use(groupBy as never)
    await expect(readTopMedia(null, RANGE, 'requests')).rejects.toThrow('base occupée')
    expect(await readTopMedia(null, RANGE, 'requests')).toEqual([])
  })

  it('export (grande limite) : une seule requête avec tous les compteurs, sans cache', async () => {
    const groupBy = database([row('a', 20261205, 5)], 5)
    use(groupBy)
    await readTopMedia(null, RANGE, 'requests', 5000)
    await readTopMedia(null, RANGE, 'requests', 5000)
    expect(groupBy).toHaveBeenCalledTimes(2)
    expect(groupBy.mock.calls[0]![0]._sum).toMatchObject({ requests: true, bytes: true })
  })
})
