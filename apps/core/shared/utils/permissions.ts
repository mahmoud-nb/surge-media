/**
 * Rôles, permissions et portées : source de vérité unique, auto-importée côté app et côté
 * serveur. Le serveur applique ces règles (server/utils/access.ts, requireAuth) ; l'interface
 * ne fait que masquer ce qui est interdit.
 *
 * Deux niveaux :
 *  - le rôle de plateforme (User.role) donne des permissions globales et les portées dans la
 *    bibliothèque de l'organisation ;
 *  - le rôle de projet (ProjectMember.role) donne les portées dans ce projet, encadrées par
 *    le rôle de plateforme (plafond, et plancher pour un gestionnaire). Un ADMIN est
 *    propriétaire de tous les projets sans en être membre ; un MANAGER, de ceux dont il est membre.
 * Un rôle n'est qu'un ensemble de portées : les jetons d'accès utilisent le même vocabulaire.
 */

// ─── Plateforme ──────────────────────────────────────────────────────────────

/**
 * Doit rester identique à l'enum `Role` de prisma/schema.prisma (vérifié à la compilation) ; du plus
 * au moins privilégié (ordre d'affichage).
 */
export const ROLES = ['ADMIN', 'MANAGER', 'DEVELOPER', 'EDITOR'] as const
export type Role = (typeof ROLES)[number]

export const PERMISSIONS = [
  'library:read', // consulter la bibliothèque de l'organisation (et dupliquer ses médias)
  'library:manage', // envoyer, modifier et supprimer des médias de la bibliothèque
  'projects:create', // créer des projets (le créateur en devient propriétaire)
  'projects:all', // accès à tous les projets comme propriétaire, sans en être membre
  'tokens:personal', // jetons d'accès personnels
  'api:docs', // documentation interactive de l'API (requêtes de test avec une clé publique)
  'users:invite', // inviter des comptes (rôles de invitableRoles) et suivre ses invitations
  'users:manage', // tous les comptes et rôles de plateforme
  'audit:read', // journal d'audit de toute l'installation
  'settings:manage', // réglages de l'installation : politique de la bibliothèque, préréglages globaux
  'tags:global', // liste des étiquettes globales (bibliothèque et tous les projets) : créer, modifier, supprimer
  'tags:confidential', // voir, filtrer et affecter les étiquettes confidentielles (interface connectée seulement)
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  MANAGER: ['library:read', 'projects:create', 'tokens:personal', 'api:docs', 'users:invite', 'tags:confidential'],
  DEVELOPER: ['library:read', 'tokens:personal', 'api:docs'],
  EDITOR: ['library:read'],
}

export function hasPermission(role: Role | null | undefined, permission: Permission): boolean {
  return role ? ROLE_PERMISSIONS[role].includes(permission) : false
}

/** Rôles de plateforme qu'un compte peut attribuer en invitant quelqu'un. */
const INVITABLE_ROLES: Record<Role, readonly Role[]> = {
  ADMIN: ROLES,
  MANAGER: ['DEVELOPER', 'EDITOR'],
  DEVELOPER: [],
  EDITOR: [],
}

export function invitableRoles(role: Role | null | undefined): Role[] {
  return role ? [...INVITABLE_ROLES[role]] : []
}

// ─── Portées ─────────────────────────────────────────────────────────────────

/** Portées sur les médias d'un espace (bibliothèque ou projet). */
export const MEDIA_SCOPES = ['media:read', 'media:upload', 'media:write', 'media:delete'] as const
export type MediaScope = (typeof MEDIA_SCOPES)[number]

/** Portées sur un projet lui-même. */
export const PROJECT_SCOPES = ['project:read', 'project:credentials', 'project:members', 'project:settings'] as const
export type ProjectScope = (typeof PROJECT_SCOPES)[number]

/**
 * Portée sur la liste des étiquettes d'un projet (créer, modifier, supprimer) ; l'affectation à un
 * média relève de `media:write`. La liste globale relève de la permission `tags:global`.
 */
export const TAG_SCOPES = ['tags:manage'] as const
export type TagScope = (typeof TAG_SCOPES)[number]

/**
 * Lecture des statistiques de diffusion du projet par l'API v1 (architecture-analytics § 10, AN15). Facultative,
 * jamais pour une clé publique ni un jeton délégué : le trafic d'un site serait lisible depuis son code source.
 * L'administration ne s'en sert pas (`media:read` de l'espace suffit, AN16).
 */
export const STATS_SCOPES = ['stats:read'] as const
export type StatsReadScope = (typeof STATS_SCOPES)[number]

export type Scope = MediaScope | ProjectScope | TagScope | StatsReadScope

/** Doit rester identique à l'enum `ProjectRole` de prisma/schema.prisma ; du plus au moins privilégié. */
export const PROJECT_ROLES = ['OWNER', 'DEVELOPER', 'EDITOR'] as const
export type ProjectRole = (typeof PROJECT_ROLES)[number]

export const PROJECT_ROLE_SCOPES: Record<ProjectRole, readonly Scope[]> = {
  OWNER: [...PROJECT_SCOPES, ...MEDIA_SCOPES, ...TAG_SCOPES, ...STATS_SCOPES],
  DEVELOPER: ['project:read', 'project:credentials', ...MEDIA_SCOPES, ...STATS_SCOPES],
  EDITOR: ['project:read', ...MEDIA_SCOPES, ...STATS_SCOPES],
}

/** Rôle de projet le plus élevé que peut exercer chaque rôle de plateforme. */
export const PROJECT_ROLE_CEILING: Record<Role, ProjectRole> = {
  ADMIN: 'OWNER',
  MANAGER: 'OWNER',
  DEVELOPER: 'DEVELOPER',
  EDITOR: 'EDITOR',
}

/** Rôle de projet minimal d'un membre : un gestionnaire administre tout projet dont il est membre. */
export const PROJECT_ROLE_FLOOR: Partial<Record<Role, ProjectRole>> = {
  MANAGER: 'OWNER',
}

/** Portées conservées dans un projet archivé : lecture, désarchivage et suppression. */
export const ARCHIVED_PROJECT_SCOPES: readonly Scope[] = ['project:read', 'project:settings', 'media:read']

/** Rang d'un rôle de projet (plus il est élevé, plus le rôle est privilégié). */
function projectRoleRank(role: ProjectRole): number {
  return PROJECT_ROLES.length - PROJECT_ROLES.indexOf(role)
}

/** Rôles de projet attribuables à un utilisateur selon son rôle de plateforme (entre plancher et plafond). */
export function assignableProjectRoles(platformRole: Role): ProjectRole[] {
  const ceiling = projectRoleRank(PROJECT_ROLE_CEILING[platformRole])
  const floor = PROJECT_ROLE_FLOOR[platformRole]
  const minimum = floor ? projectRoleRank(floor) : 0
  return PROJECT_ROLES.filter(role => projectRoleRank(role) <= ceiling && projectRoleRank(role) >= minimum)
}

/**
 * Rôle de membre ramené entre le plancher et le plafond du rôle de plateforme (un MANAGER membre
 * est donc propriétaire). Sert aussi à normaliser les adhésions quand le rôle de plateforme change.
 */
export function clampProjectRole(platformRole: Role, memberRole: ProjectRole): ProjectRole {
  const ceiling = PROJECT_ROLE_CEILING[platformRole]
  const floor = PROJECT_ROLE_FLOOR[platformRole]
  if (projectRoleRank(memberRole) > projectRoleRank(ceiling)) return ceiling
  if (floor && projectRoleRank(memberRole) < projectRoleRank(floor)) return floor
  return memberRole
}

/**
 * Rôle exercé dans un projet : propriétaire pour qui a `projects:all` (ADMIN), sinon le rôle de
 * membre encadré par le rôle de plateforme (clampProjectRole) ; null si l'utilisateur n'a pas accès
 * au projet.
 */
export function effectiveProjectRole(platformRole: Role, memberRole: ProjectRole | null | undefined): ProjectRole | null {
  if (hasPermission(platformRole, 'projects:all')) return 'OWNER'
  return memberRole ? clampProjectRole(platformRole, memberRole) : null
}

/** Espace vu par le moteur de portées (les données nécessaires, sans accès à la base). */
export type SpaceContext
  = | { type: 'library' }
    | { type: 'project', memberRole: ProjectRole | null | undefined, archived: boolean }

/** Portées d'un utilisateur dans un espace ; liste vide = espace invisible pour lui. */
export function spaceScopes(platformRole: Role, space: SpaceContext): Scope[] {
  if (space.type === 'library') {
    if (hasPermission(platformRole, 'library:manage')) return [...MEDIA_SCOPES]
    return hasPermission(platformRole, 'library:read') ? ['media:read'] : []
  }
  const role = effectiveProjectRole(platformRole, space.memberRole)
  if (!role) return []
  const scopes = PROJECT_ROLE_SCOPES[role]
  return space.archived ? scopes.filter(scope => ARCHIVED_PROJECT_SCOPES.includes(scope)) : [...scopes]
}

export function hasScope(scopes: readonly string[], scope: Scope): boolean {
  return scopes.includes(scope)
}

// ─── Identifiants d'API ──────────────────────────────────────────────────────

/**
 * Portées qu'un identifiant d'API (jeton personnel, clé) peut porter : jamais de gestion des accès
 * (membres, clés, origines, réglages). `project:read` et `media:read` sont toujours inclus.
 * `tags:manage` : liste des étiquettes du projet (jamais les étiquettes globales ni confidentielles).
 * `stats:read` : statistiques de diffusion du projet (AN-2).
 */
export const TOKEN_SCOPES = ['project:read', ...MEDIA_SCOPES, ...TAG_SCOPES, ...STATS_SCOPES] as const satisfies readonly Scope[]
export type TokenScope = (typeof TOKEN_SCOPES)[number]

/** Portées incluses d'office dans tout identifiant. */
export const TOKEN_BASE_SCOPES = ['project:read', 'media:read'] as const satisfies readonly TokenScope[]

/** Portées que l'on peut ajouter à un jeton personnel ou à une clé secrète. */
export const TOKEN_OPTIONAL_SCOPES = ['media:upload', 'media:write', 'media:delete', 'tags:manage', 'stats:read'] as const satisfies readonly TokenScope[]
export type TokenOptionalScope = (typeof TOKEN_OPTIONAL_SCOPES)[number]

/** Portées qu'un jeton délégué peut demander : celles des médias, jamais la gestion des étiquettes. */
export const DELEGATED_TOKEN_SCOPES = ['project:read', ...MEDIA_SCOPES] as const satisfies readonly TokenScope[]
export type DelegatedTokenScope = (typeof DELEGATED_TOKEN_SCOPES)[number]

/**
 * Portées demandées pour une clé de projet que son créateur ne détient pas lui-même dans le projet
 * (TG6) : une clé ne donne jamais plus que les droits de qui la crée (un développeur, qui crée des
 * clés, n'obtient pas ainsi `tags:manage`). Liste vide = création permise.
 */
export function unheldScopes(requested: readonly string[], creatorScopes: readonly Scope[]): string[] {
  return requested.filter(scope => !(creatorScopes as readonly string[]).includes(scope))
}

/** Portées complètes d'un identifiant : portées de base + portées choisies, dans l'ordre canonique. */
export function tokenScopes(optional: readonly string[]): TokenScope[] {
  return TOKEN_SCOPES.filter(scope => (TOKEN_BASE_SCOPES as readonly string[]).includes(scope) || optional.includes(scope))
}

/**
 * Ce qu'il faut savoir d'un identifiant pour calculer ses portées dans un espace (projet actif,
 * ou bibliothèque pour un jeton personnel) — sans accès à la base :
 *   - jeton personnel : l'espace fait-il partie de sa sélection, et quelles portées son
 *     propriétaire y a-t-il aujourd'hui (spaceScopes) ;
 *   - clé secrète ou publique : l'espace est-il son projet ;
 *   - jeton délégué : l'espace est-il son projet, et quelles portées son émetteur (clé secrète ou
 *     jeton personnel) y a-t-il aujourd'hui.
 */
export type CredentialContext
  = | { type: 'PERSONAL', scopes: readonly string[], inSelection: boolean, ownerScopes: readonly Scope[] }
    | { type: 'SECRET', scopes: readonly string[], ownProject: boolean }
    | { type: 'PUBLISHABLE', ownProject: boolean }
    | { type: 'DELEGATED', scopes: readonly string[], ownProject: boolean, issuerScopes: readonly TokenScope[] }

/**
 * Portées effectives d'un identifiant dans un espace ; liste vide = espace invisible (404).
 * Un jeton personnel ne dépasse jamais les droits actuels de son propriétaire, un jeton délégué ceux
 * de son émetteur ; une clé publique ne lit que les médias publics (restriction appliquée par
 * l'appelant sur les requêtes). Un jeton délégué n'a que les portées demandées à son émission (pas
 * de lecture d'office : un jeton d'envoi seul ne liste pas les médias).
 */
export function credentialScopes(credential: CredentialContext): TokenScope[] {
  switch (credential.type) {
    case 'PERSONAL':
      if (!credential.inSelection) return []
      return TOKEN_SCOPES.filter(scope => credential.scopes.includes(scope) && credential.ownerScopes.includes(scope))
    case 'SECRET':
      return credential.ownProject ? TOKEN_SCOPES.filter(scope => credential.scopes.includes(scope)) : []
    case 'PUBLISHABLE':
      return credential.ownProject ? [...TOKEN_BASE_SCOPES] : []
    case 'DELEGATED':
      if (!credential.ownProject) return []
      // Jamais tags:manage, même si la charge le portait (le schéma de la charge le refuse déjà).
      return DELEGATED_TOKEN_SCOPES.filter(scope => credential.scopes.includes(scope) && credential.issuerScopes.includes(scope))
  }
}
