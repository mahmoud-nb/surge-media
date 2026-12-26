import { randomBytes } from 'node:crypto'
import { cancel, confirm, intro, isCancel, log, outro } from '@clack/prompts'
import type { CliContext } from './database'
import { openInstanceSqlClient } from './lib/instance-sql'
import type { SqlClient } from './lib/sql-client'

/**
 * `surge-media sso disable` : arrête la connexion par le fournisseur d'identité directement en base, pour l'exploitant du
 * serveur (fournisseur en panne ou mal réglé, compte de secours perdu). La connexion par mot de passe revient pour tous,
 * sans redémarrage ; réglages, secret client et comptes reliés sont gardés, le SSO se réactive depuis les Réglages.
 * Inscrit au journal d'audit comme un changement fait dans l'administration (`settings.updated`, `by: cli`).
 * Architecture : .claude/architecture-sso.md § 8.
 */

const SSO_SETTING_KEY = 'sso'

/** Réglages enregistrés, sans validation : seuls ces champs servent à la CLI, les autres sont réécrits tels quels. */
interface StoredSsoFields extends Record<string, unknown> {
  enabled?: unknown
  name?: unknown
  issuer?: unknown
  passwordLogin?: unknown
}

/** Le JSON arrive en texte (SQLite, MySQL) ou déjà lu (PostgreSQL). Null : absent ou illisible, comme pour le serveur. */
export async function readSsoFields(db: SqlClient): Promise<StoredSsoFields | null> {
  const q = db.quote
  const rows = await db.query<{ value: unknown }>(`SELECT ${q('value')} FROM ${q('Setting')} WHERE ${q('key')} = ?`, [SSO_SETTING_KEY])
  let value = rows[0]?.value
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    }
    catch {
      return null
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as StoredSsoFields : null
}

export async function runSsoDisable(ctx: CliContext, args: { yes?: boolean }): Promise<void> {
  const { t } = ctx
  intro(t('intro.ssoDisable'))

  let db: SqlClient
  try {
    db = await openInstanceSqlClient(ctx)
  }
  catch (error) {
    fail((error as Error).message)
  }

  try {
    const q = db.quote
    const current = await readSsoFields(db)
    if (current?.enabled !== true) {
      outro(t(current ? 'ssoDisable.already' : 'ssoDisable.none'))
      return
    }

    log.info(t('ssoDisable.current', { name: String(current.name ?? ''), issuer: String(current.issuer ?? '') }))
    if (!args.yes) {
      // Script ou « docker compose exec -T » : sans terminal, la question resterait sans réponse et la commande semblerait réussie.
      if (!process.stdin.isTTY) fail(t('ssoDisable.needsYes'))
      const confirmed = await confirm({ message: t('ssoDisable.confirm'), initialValue: false })
      if (isCancel(confirmed) || !confirmed) {
        cancel(t('cancelled'))
        return
      }
    }

    const now = new Date()
    await db.transaction(async () => {
      // Relu ici : les réglages ont pu changer pendant la confirmation.
      const latest = await readSsoFields(db)
      if (latest?.enabled !== true) return
      await db.run(`UPDATE ${q('Setting')} SET ${q('value')} = ?, ${q('updatedAt')} = ? WHERE ${q('key')} = ?`, [JSON.stringify({ ...latest, enabled: false }), db.date(now), SSO_SETTING_KEY])
      await db.run(
        `INSERT INTO ${q('AuditEvent')} (${q('id')}, ${q('at')}, ${q('action')}, ${q('data')}) VALUES (?, ?, ?, ?)`,
        [`cli${randomBytes(11).toString('hex')}`, db.date(now), 'settings.updated', JSON.stringify({ section: 'sso', fields: ['enabled'], changes: { ssoEnabled: { from: true, to: false } }, by: 'cli' })],
      )
    })
    log.info(t('ssoDisable.next'))
    outro(t('ssoDisable.done'))
  }
  finally {
    await db.close()
  }
}

function fail(message: string): never {
  cancel(message)
  process.exit(1)
}
