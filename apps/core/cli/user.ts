import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { cancel, confirm, intro, isCancel, log, outro } from '@clack/prompts'
import { PASSWORD_LINK_TTL_MS } from '../shared/utils/users'
import type { CliContext } from './database'
import { readEnvFile } from './lib/env-file'
import { openInstanceSqlClient } from './lib/instance-sql'
import { ENV_FILE } from './lib/project'
import type { SqlClient } from './lib/sql-client'
import { readSsoFields } from './sso'

/**
 * `surge-media user mfa-reset <e-mail> | --all` : réinitialise la double authentification d'un compte (ou de
 * tous) directement en base, pour l'exploitant du serveur — dernier administrateur qui a perdu son
 * téléphone et ses codes de secours, ou clé NUXT_MFA_ENCRYPTION_KEY perdue. Secret, codes de secours et
 * appareils de confiance sont retirés ; l'action est inscrite au journal d'audit (`user.mfa_reset`,
 * `by: cli`, sans auteur). Architecture : .claude/architecture-mfa.md § 8.
 */
export async function runMfaReset(ctx: CliContext, args: { email?: string, all?: boolean, yes?: boolean }): Promise<void> {
  const { t } = ctx
  intro(t('intro.mfaReset'))
  const email = args.email?.trim().toLowerCase()
  if (!email === !args.all) fail(t('mfaReset.target'))

  let db: SqlClient
  try {
    db = await openInstanceSqlClient(ctx)
  }
  catch (error) {
    fail((error as Error).message)
  }

  try {
    const q = db.quote
    const users = email
      ? await db.query<{ id: string, email: string, mfaSecret: string | null }>(`SELECT ${q('id')}, ${q('email')}, ${q('mfaSecret')} FROM ${q('User')} WHERE ${q('email')} = ?`, [email])
      : await db.query<{ id: string, email: string, mfaSecret: string | null }>(`SELECT ${q('id')}, ${q('email')}, ${q('mfaSecret')} FROM ${q('User')} WHERE ${q('mfaSecret')} IS NOT NULL`)
    if (email && !users.length) fail(t('mfaReset.unknown', { email }))
    const targets = users.filter(user => user.mfaSecret)
    if (!targets.length) {
      outro(email ? t('mfaReset.notEnabled', { email }) : t('mfaReset.none'))
      return
    }

    log.info(targets.map(user => `• ${user.email}`).join('\n'))
    if (!args.yes) {
      const confirmed = await confirm({ message: t('mfaReset.confirm', { count: targets.length }), initialValue: false })
      if (isCancel(confirmed) || !confirmed) {
        cancel(t('cancelled'))
        return
      }
    }

    const now = new Date()
    await db.transaction(async () => {
      for (const user of targets) {
        await db.run(`UPDATE ${q('User')} SET ${q('mfaSecret')} = NULL, ${q('mfaEnabledAt')} = NULL, ${q('mfaLastStep')} = NULL, ${q('updatedAt')} = ? WHERE ${q('id')} = ?`, [db.date(now), user.id])
        await db.run(`DELETE FROM ${q('MfaRecoveryCode')} WHERE ${q('userId')} = ?`, [user.id])
        await db.run(`DELETE FROM ${q('TrustedDevice')} WHERE ${q('userId')} = ?`, [user.id])
        await db.run(
          `INSERT INTO ${q('AuditEvent')} (${q('id')}, ${q('at')}, ${q('action')}, ${q('targetType')}, ${q('targetId')}, ${q('data')}) VALUES (?, ?, ?, ?, ?, ?)`,
          [`cli${randomBytes(11).toString('hex')}`, db.date(now), 'user.mfa_reset', 'user', user.id, JSON.stringify({ label: user.email, by: 'cli' })],
        )
      }
    })
    outro(t('mfaReset.done', { count: targets.length }))
  }
  finally {
    await db.close()
  }
}

/**
 * `surge-media user password-link <e-mail>` : lien à usage unique pour choisir le mot de passe d'un compte, comme celui
 * de l'administration (server/utils/password-tokens.ts), pour l'exploitant du serveur — dernier administrateur qui a oublié
 * son mot de passe, ou compte de secours du SSO. Le mot de passe actuel reste valable jusqu'à l'utilisation du lien, qui
 * ferme les sessions du compte. Inscrit au journal d'audit (`user.password_link`, `by: cli`), sans le lien.
 * Architecture : .claude/architecture-sso.md § 8.
 */
export async function runPasswordLink(ctx: CliContext, args: { email?: string }): Promise<void> {
  const { t } = ctx
  intro(t('intro.passwordLink'))
  const email = args.email?.trim().toLowerCase()
  if (!email) fail(t('passwordLink.target'))

  let db: SqlClient
  try {
    db = await openInstanceSqlClient(ctx)
  }
  catch (error) {
    fail((error as Error).message)
  }

  try {
    const q = db.quote
    // Booléens : 0 ou 1 (SQLite, MySQL), vrai ou faux (PostgreSQL).
    const [user] = await db.query<{ id: string, email: string, passwordHash: string | null, mfaSecret: string | null, isActive: unknown, emergencyLogin: unknown }>(
      `SELECT ${['id', 'email', 'passwordHash', 'mfaSecret', 'isActive', 'emergencyLogin'].map(q).join(', ')} FROM ${q('User')} WHERE ${q('email')} = ?`,
      [email],
    )
    if (!user) fail(t('passwordLink.unknown', { email }))
    if (!user.isActive) fail(t('passwordLink.inactive', { email }))

    const identities = await db.query<{ id: string }>(`SELECT ${q('id')} FROM ${q('UserIdentity')} WHERE ${q('userId')} = ?`, [user.id])
    const purpose = user.passwordHash !== null || identities.length ? 'RESET' : 'INVITATION'
    const token = randomBytes(32).toString('base64url')
    const now = new Date()
    const expiresAt = new Date(now.getTime() + PASSWORD_LINK_TTL_MS[purpose])
    await db.transaction(async () => {
      await db.run(`DELETE FROM ${q('PasswordToken')} WHERE ${q('userId')} = ? AND ${q('usedAt')} IS NULL`, [user.id])
      await db.run(
        `INSERT INTO ${q('PasswordToken')} (${['id', 'userId', 'purpose', 'tokenHash', 'expiresAt', 'createdAt'].map(q).join(', ')}) VALUES (?, ?, ?, ?, ?, ?)`,
        [`cli${randomBytes(11).toString('hex')}`, user.id, purpose, createHash('sha256').update(token).digest('hex'), db.date(expiresAt), db.date(now)],
      )
      await db.run(
        `INSERT INTO ${q('AuditEvent')} (${q('id')}, ${q('at')}, ${q('action')}, ${q('targetType')}, ${q('targetId')}, ${q('data')}) VALUES (?, ?, ?, ?, ?, ?)`,
        [`cli${randomBytes(11).toString('hex')}`, db.date(now), 'user.password_link', 'user', user.id, JSON.stringify({ label: user.email, purpose, by: 'cli' })],
      )
    })

    // Le serveur refuse alors ce mot de passe tant que le SSO est en service (il peut aussi ne pas l'être : licence, secret).
    const sso = await readSsoFields(db)
    if (sso?.enabled === true && sso.passwordLogin === 'emergency' && !user.emergencyLogin) log.warn(t('passwordLink.restricted'))
    if (user.mfaSecret) log.info(t('passwordLink.mfa', { email: user.email }))

    const siteUrl = (process.env.NUXT_SITE_URL || readEnvFile(join(ctx.instanceDir, ENV_FILE)).NUXT_SITE_URL || '').trim().replace(/\/+$/, '')
    if (!siteUrl) log.warn(t('passwordLink.noSiteUrl'))
    log.success(t('passwordLink.created', { email: user.email, expires: `${expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` }))
    // Seul sur sa ligne et sans décor : il se copie en entier, même quand le terminal le replie.
    console.log(`\n${siteUrl}/password/${token}\n`)
    outro(t('passwordLink.hint'))
  }
  finally {
    await db.close()
  }
}

function fail(message: string): never {
  cancel(message)
  process.exit(1)
}
