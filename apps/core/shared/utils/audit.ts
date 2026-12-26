/**
 * Journal d'audit : actions enregistrées (server/utils/audit.ts) et catégories de filtrage.
 * Une action = « <catégorie>.<verbe> » ; son libellé est traduit par `audit.actions.<action>`.
 */

export const AUDIT_ACTIONS = [
  'project.created',
  'project.updated',
  'project.archived',
  'project.restored',
  'project.deleted',
  'member.added',
  'member.role_changed',
  'member.removed',
  'key.created',
  'key.rotated',
  'key.revoked',
  'key.deleted',
  'token.created',
  'token.revoked',
  'token.deleted',
  'origin.added',
  'origin.removed',
  // Webhooks (.claude/architecture-webhooks.md) : data.label = URL ; data.changes (url, events, description, enabled) ;
  // webhook.disabled = désactivation automatique (auteur système), data.reason = failing | gone | backlog. Jamais de secret.
  'webhook.created',
  'webhook.updated',
  'webhook.secret_rotated',
  'webhook.deleted',
  'webhook.disabled',
  'media.visibility_changed',
  'media.moved',
  'media.deleted',
  // « Traiter les médias existants » (phase D3) : data.count = tâches créées.
  'media.processing_backfill',
  'user.created',
  'user.updated',
  'user.deleted',
  'user.password_link',
  'user.sessions_revoked',
  'user.device_trusted',
  'user.devices_revoked',
  'user.link_emailed',
  // Double authentification : data.by = self | admin | cli (désactivation, réinitialisation),
  // data.remaining = codes de secours restants. Jamais de secret ni de code.
  'user.mfa_enabled',
  'user.mfa_disabled',
  'user.mfa_reset',
  'user.mfa_recovery_used',
  'user.mfa_recovery_regenerated',
  // SSO (.claude/architecture-sso.md) : identité du fournisseur reliée ou déliée, data.by = sso (à la connexion) | self |
  // admin ; connexion d'un compte de secours quand le mot de passe leur est réservé. `user.created` et
  // `user.updated` portent data.by = sso quand le fournisseur en est l'origine.
  'user.sso_linked',
  'user.sso_unlinked',
  'user.emergency_login',
  'preset.created',
  'preset.updated',
  'preset.deleted',
  // Étiquettes (globales ou d'un projet) : data.level = global | project ; data.changes (nom, slug,
  // couleur, confidentialité) ; data.mediaCount à la suppression. L'affectation n'est pas journalisée.
  'tag.created',
  'tag.updated',
  'tag.deleted',
  'settings.updated',
  // Licence commerciale : data.id = numéro de licence, data.label = titulaire, data.plan ; jamais le jeton.
  // Remise à zéro du repère de la date de référence (CLI) : data.from / data.to (ISO), data.by = cli.
  // Usage déclaré de l'instance : data.from (null si aucun) / data.to (evaluation | community | commercial),
  // data.by = cli quand la déclaration vient de la CLI.
  'settings.license_installed',
  'settings.license_removed',
  'settings.license_clock_reset',
  'settings.license_usage_declared',
  // Statistiques de diffusion (.claude/architecture-analytics.md) : data.changes (referrers) ; effacement :
  // data.all ou data.before (AAAA-MM-JJ), data.deleted = lignes supprimées, data.by = cli depuis la CLI.
  'settings.analytics_updated',
  'settings.analytics_purged',
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export const AUDIT_CATEGORIES = ['project', 'member', 'key', 'token', 'origin', 'webhook', 'media', 'user', 'preset', 'tag', 'settings'] as const
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]

export function auditCategory(action: string): AuditCategory | null {
  const category = action.split('.')[0]
  return (AUDIT_CATEGORIES as readonly string[]).includes(category ?? '') ? category as AuditCategory : null
}
