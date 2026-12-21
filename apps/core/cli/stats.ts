import { randomBytes } from 'node:crypto'
import { cancel, confirm, intro, isCancel, log, outro } from '@clack/prompts'
import { ANALYTICS_TABLES, parseDayIso, purgeBounds } from '../shared/utils/analytics'
import type { CliContext } from './database'
import { openInstanceSqlClient } from './lib/instance-sql'
import type { SqlClient } from './lib/sql-client'

/**
 * `surge-media stats purge --all | --before <AAAA-MM-JJ>` : efface les statistiques de diffusion, toutes ou celles qui
 * précèdent ce jour (fuseau des statistiques ; heures avant ce jour à 0 h UTC, mois entièrement antérieurs à son mois).
 * `--all` oublie aussi la dernière diffusion des médias. Serveur arrêté ou non : un serveur actif réécrit au plus une
 * minute de compteurs. Inscrit au journal d'audit (`settings.analytics_purged`, `by: cli`).
 * Architecture : .claude/architecture-analytics.md § 9.3.
 */
export async function runStatsPurge(ctx: CliContext, args: { before?: string, all?: boolean, yes?: boolean }): Promise<void> {
  const { t } = ctx
  intro(t('intro.statsPurge'))
  const beforeDay = args.before === undefined ? null : parseDayIso(args.before.trim())
  if (args.before !== undefined && beforeDay === null) fail(t('statsPurge.badDate', { value: args.before }))
  if (!args.all === (beforeDay === null)) fail(t('statsPurge.target'))

  let db: SqlClient
  try {
    db = await openInstanceSqlClient(ctx)
  }
  catch (error) {
    fail((error as Error).message)
  }

  try {
    const q = db.quote
    const bounds = beforeDay === null ? null : purgeBounds(beforeDay)
    const where = bounds
      ? ` WHERE (${q('bucket')} = 'hour' AND ${q('period')} < ?) OR (${q('bucket')} = 'day' AND ${q('period')} < ?) OR (${q('bucket')} = 'month' AND ${q('period')} < ?)`
      : ''
    const params = bounds ? [bounds.hour, bounds.day, bounds.month] : []

    let count = 0
    for (const table of ANALYTICS_TABLES) {
      const [row] = await db.query<{ count: number | bigint | string }>(`SELECT COUNT(*) AS ${q('count')} FROM ${q(table)}${where}`, params)
      count += Number(row?.count ?? 0)
    }
    if (count === 0 && !args.all) {
      outro(t('statsPurge.none'))
      return
    }

    log.info(args.all ? t('statsPurge.summaryAll', { count }) : t('statsPurge.summaryBefore', { count, before: args.before!.trim() }))
    if (!args.yes) {
      const confirmed = await confirm({ message: t('statsPurge.confirm'), initialValue: false })
      if (isCancel(confirmed) || !confirmed) {
        cancel(t('cancelled'))
        return
      }
    }

    let deleted = 0
    const now = new Date()
    await db.transaction(async () => {
      for (const table of ANALYTICS_TABLES) deleted += await db.run(`DELETE FROM ${q(table)}${where}`, params)
      if (args.all) await db.run(`UPDATE ${q('Media')} SET ${q('lastServedHour')} = NULL WHERE ${q('lastServedHour')} IS NOT NULL`)
      await db.run(
        `INSERT INTO ${q('AuditEvent')} (${q('id')}, ${q('at')}, ${q('action')}, ${q('data')}) VALUES (?, ?, ?, ?)`,
        [`cli${randomBytes(11).toString('hex')}`, db.date(now), 'settings.analytics_purged', JSON.stringify({ ...(args.all ? { all: true } : { before: args.before!.trim() }), deleted, by: 'cli' })],
      )
    })
    outro(t('statsPurge.done', { count: deleted }))
  }
  finally {
    await db.close()
  }
}

function fail(message: string): never {
  cancel(message)
  process.exit(1)
}
