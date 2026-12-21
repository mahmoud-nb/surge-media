import { API_COUNTERS, MEDIA_COUNTERS, SPACE_COUNTERS } from '#shared/utils/analytics'
import type { DatabaseProvider } from '#shared/database'
import type { AnalyticsBatch, AnalyticsCollector } from './collector'
import { buildIncrementStatement, buildLastServedStatement, chunk, type IncrementTable, type SqlStatement, type SqlValue } from './sql'

/**
 * Écriture des compteurs (architecture-analytics § 6.3) : lots de 500 lignes, une instruction additive par lot,
 * pause entre deux lots (sous SQLite, le verrou d'écriture n'est tenu que le temps d'un lot). Chaque lot écrit retire
 * ses lignes du lot en mémoire : après un échec, seul le reste est remis au collecteur, sans double compte ; un lot
 * qui échoue trois fois de suite est abandonné (avertissement).
 */

export const SPACE_USAGE: IncrementTable = { table: 'SpaceUsage', keys: ['space', 'bucket', 'period'], counters: SPACE_COUNTERS }
export const MEDIA_USAGE: IncrementTable = { table: 'MediaUsage', keys: ['mediaId', 'space', 'bucket', 'period'], counters: MEDIA_COUNTERS }
export const USAGE_BREAKDOWN: IncrementTable = { table: 'UsageBreakdown', keys: ['space', 'bucket', 'period', 'dimension', 'value'], counters: ['requests', 'bytes'] }
export const API_USAGE: IncrementTable = { table: 'ApiUsage', keys: ['space', 'bucket', 'period', 'credential', 'route', 'status'], counters: API_COUNTERS }

const MAX_ATTEMPTS = 3

export interface SqlExecutor {
  execute: (statement: SqlStatement) => Promise<unknown>
}

export interface FlushReport {
  /** Lignes écrites (toutes tables). */
  rows: number
  /** Durée totale et plus longue instruction (ms). */
  durationMs: number
  longestMs: number
  /** Lots abandonnés après trois échecs. */
  dropped: number
  error: unknown
}

export type FlushStep
  = | { kind: 'rows', table: IncrementTable, rows: SqlValue[][], done: () => void }
    | { kind: 'served', ids: string[], hour: number, done: () => void }

/** Étapes d'écriture d'un lot, chacune retirant ses lignes du lot une fois écrite. */
export function batchSteps(batch: AnalyticsBatch): FlushStep[] {
  const { hour, day } = batch.window
  const steps: FlushStep[] = []

  const spaceEntries = [...batch.spaces.entries()]
  for (const part of chunk(spaceEntries, 250)) {
    const rows: SqlValue[][] = []
    for (const [space, totals] of part) {
      const counters = SPACE_COUNTERS.map(counter => totals[counter])
      if (counters.every(value => value === 0)) continue
      rows.push([space, 'hour', hour, ...counters], [space, 'day', day, ...counters])
    }
    steps.push({ kind: 'rows', table: SPACE_USAGE, rows, done: () => part.forEach(([space]) => batch.spaces.delete(space)) })
  }

  for (const part of chunk([...batch.media.entries()])) {
    const rows: SqlValue[][] = part.map(([key, totals]) => {
      const separator = key.indexOf('|')
      return [key.slice(0, separator), key.slice(separator + 1), 'day', day, ...MEDIA_COUNTERS.map(counter => totals[counter])]
    })
    steps.push({ kind: 'rows', table: MEDIA_USAGE, rows, done: () => part.forEach(([key]) => batch.media.delete(key)) })
  }

  for (const part of chunk([...batch.breakdowns.entries()])) {
    const rows: SqlValue[][] = part.map(([key, counters]) => {
      const [space, dimension, value] = key.split('\u0000') as [string, string, string]
      return [space, 'day', day, dimension, value, counters.requests, counters.bytes]
    })
    steps.push({ kind: 'rows', table: USAGE_BREAKDOWN, rows, done: () => part.forEach(([key]) => batch.breakdowns.delete(key)) })
  }

  // Appels de l'API : heure et jour, comme les espaces (deux lignes par clé).
  for (const part of chunk([...batch.api.entries()], 250)) {
    const rows: SqlValue[][] = []
    for (const [key, totals] of part) {
      const [space, credential, route, status] = key.split('\u0000') as [string, string, string, string]
      const counters = API_COUNTERS.map(counter => totals[counter])
      rows.push([space, 'hour', hour, credential, route, Number(status), ...counters], [space, 'day', day, credential, route, Number(status), ...counters])
    }
    steps.push({ kind: 'rows', table: API_USAGE, rows, done: () => part.forEach(([key]) => batch.api.delete(key)) })
  }

  for (const part of chunk([...batch.served])) {
    steps.push({ kind: 'served', ids: part, hour, done: () => part.forEach(id => batch.served.delete(id)) })
  }
  return steps
}

function stepStatement(provider: DatabaseProvider, step: FlushStep): SqlStatement | null {
  return step.kind === 'served'
    ? buildLastServedStatement(provider, step.ids, step.hour)
    : buildIncrementStatement(provider, step.table, step.rows)
}

const pause = () => new Promise<void>(resolve => setImmediate(resolve))

/** Écrit les lots ; ce qui n'a pas pu l'être est remis au collecteur. */
export async function flushBatches(collector: AnalyticsCollector, batches: AnalyticsBatch[], provider: DatabaseProvider, executor: SqlExecutor): Promise<FlushReport> {
  const report: FlushReport = { rows: 0, durationMs: 0, longestMs: 0, dropped: 0, error: null }
  const started = performance.now()
  const failed: AnalyticsBatch[] = []
  for (const batch of batches) {
    try {
      for (const step of batchSteps(batch)) {
        const statement = stepStatement(provider, step)
        if (statement) {
          const before = performance.now()
          await executor.execute(statement)
          report.longestMs = Math.max(report.longestMs, performance.now() - before)
          if (step.kind === 'rows') report.rows += step.rows.length
        }
        step.done()
        await pause()
      }
    }
    catch (error) {
      report.error = error
      batch.attempts++
      if (batch.attempts >= MAX_ATTEMPTS) report.dropped++
      else failed.push(batch)
    }
  }
  if (failed.length > 0) collector.restore(failed)
  report.durationMs = performance.now() - started
  return report
}
