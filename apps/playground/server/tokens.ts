import type { IncomingMessage, ServerResponse } from 'node:http'
// Entrée serveur du client, lue depuis ses sources (comme les paquets dans le navigateur) : aucun build requis
// en local, et tsdown l'embarque dans le serveur de production (dist-server/index.mjs).
import {
  createDelegatedToken,
  DISPLAY_SCOPES,
  isSurgeApiError,
  UPLOAD_SCOPES,
  type CreateDelegatedTokenOptions,
  type DelegatedToken,
} from '../../../packages/client/src/server'
import { createRateLimiter, type RateLimiter, type RateRule } from './rate-limit'

/**
 * Émission des jetons délégués du playground (`POST /api/token`), commune au serveur Vite (mode local) et au
 * serveur de production (`server/index.ts`, derrière Caddy) : architecture-playground.md, § 5.3 (PG5).
 *
 * - `{ "purpose": "read" }` (par défaut) : `project:read` + `media:read` (médias privés, URL signées) ;
 *   `{ "purpose": "upload" }` : `UPLOAD_SCOPES`, nombre de fichiers et taille plafonnés, dossier imposé ;
 *   `{ "purpose": "manage" }` : lecture, envoi et `media:write` (actions sur les dossiers), en mode local seulement.
 * - Jetons de 15 minutes liés à l'origine du playground ; la requête doit venir de cette origine.
 * - Débit par adresse IP (en mémoire, effacé au redémarrage) quand des limites sont données.
 * - La clé secrète n'est lue qu'ici : elle n'atteint jamais le navigateur ni les réponses.
 */

export type TokenPurpose = 'read' | 'upload' | 'manage'
/** Objets servis au public, avec leur débit ; `manage` n'en fait jamais partie. */
type PublicPurpose = Exclude<TokenPurpose, 'manage'>

export interface TokenServerConfig {
  baseUrl: string
  projectId: string
  secretKey: string
  /** Origine exacte du playground (`https://playground.usesurgemedia.com`, `http://localhost:5173`). */
  origin: string
  /** Dossier imposé aux fichiers envoyés (sinon la racine du projet). */
  uploadFolderId?: string
  /** Fichiers par jeton d'envoi. */
  uploadMaxFiles: number
  /** Taille maximale d'un fichier envoyé, en octets (les plafonds du core s'appliquent en plus). */
  uploadMaxSize: number
  /** Débit par adresse IP et par objet ; `null` : pas de limite (mode local). */
  rateLimits: Record<PublicPurpose, RateRule> | null
  /** Accepter `manage` (mode local) ; faux par défaut. */
  manage?: boolean
}

/** Débit du playground public : 30 jetons de lecture par 10 minutes, 5 jetons d'envoi par heure. */
export const PUBLIC_RATE_LIMITS: Record<PublicPurpose, RateRule> = {
  read: { limit: 30, windowMs: 10 * 60_000 },
  upload: { limit: 5, windowMs: 60 * 60_000 },
}

/** Portées de chaque objet : jamais plus que ce que demandent les composants. */
const SCOPES: Record<TokenPurpose, CreateDelegatedTokenOptions['scopes']> = {
  read: DISPLAY_SCOPES,
  upload: UPLOAD_SCOPES,
  manage: [...UPLOAD_SCOPES, 'media:write'],
}

export const TOKEN_LIFETIME_SECONDS = 900
const MAX_BODY_BYTES = 1024
const MIB = 1024 * 1024

/** Variables obligatoires pour émettre des jetons. */
export const REQUIRED_VARIABLES = ['SURGE_BASE_URL', 'SURGE_PROJECT_ID', 'SURGE_SECRET_KEY', 'PLAYGROUND_ORIGIN'] as const

/**
 * Configuration lue dans les variables d'environnement. `missing` liste les variables obligatoires absentes
 * (la route répond alors 503 en le disant, sans jamais citer de valeur).
 */
export function readTokenConfig(
  env: Record<string, string | undefined>,
  options: { rateLimits: Record<PublicPurpose, RateRule> | null, uploadMaxFiles?: number, manage?: boolean },
): { config: TokenServerConfig | null, missing: string[] } {
  const missing = REQUIRED_VARIABLES.filter(name => !env[name]?.trim())
  if (missing.length > 0) return { config: null, missing }
  const origin = normalizeOrigin(env.PLAYGROUND_ORIGIN!)
  if (!origin) return { config: null, missing: ['PLAYGROUND_ORIGIN'] }
  return {
    config: {
      baseUrl: env.SURGE_BASE_URL!.trim(),
      projectId: env.SURGE_PROJECT_ID!.trim(),
      secretKey: env.SURGE_SECRET_KEY!.trim(),
      origin,
      uploadFolderId: env.PLAYGROUND_UPLOAD_FOLDER_ID?.trim() || undefined,
      uploadMaxFiles: options.uploadMaxFiles ?? 5,
      uploadMaxSize: 50 * MIB,
      rateLimits: options.rateLimits,
      manage: options.manage === true,
    },
    missing: [],
  }
}

/** Origine canonique (`schéma://hôte[:port]`, sans barre finale) ou null si la valeur n'en est pas une. */
export function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  }
  catch {
    return null
  }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Adresse IP du visiteur : `X-Forwarded-For` n'est cru que si la connexion vient de la machine elle-même (Caddy
 * sur le VPS, ou le serveur Vite) ; on prend alors la dernière adresse, celle qu'a ajoutée le mandataire.
 */
export function clientAddress(remoteAddress: string | undefined, forwardedFor: string | string[] | undefined): string {
  const remote = remoteAddress ?? 'unknown'
  if (!LOOPBACK.has(remote)) return remote
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor
  const last = header?.split(',').map(part => part.trim()).filter(Boolean).at(-1)
  return last ?? remote
}

export interface TokenRequest {
  method: string
  origin: string | undefined
  address: string
  body: string
}

export interface TokenResponse {
  status: number
  headers: Record<string, string>
  body: string
}

type Issue = (options: CreateDelegatedTokenOptions) => Promise<DelegatedToken>

export interface TokenHandlerOptions {
  /** Émission (injectée par les tests) ; `createDelegatedToken` par défaut. */
  issue?: Issue
  now?: () => number
  /** Variables manquantes : la route répond 503 en les nommant. */
  missing?: string[]
}

function parsePurpose(body: string): TokenPurpose | null {
  if (!body.trim()) return 'read'
  let value: unknown
  try {
    value = JSON.parse(body)
  }
  catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const purpose = (value as Record<string, unknown>).purpose
  if (purpose === undefined || purpose === 'read') return 'read'
  return purpose === 'upload' || purpose === 'manage' ? purpose : null
}

function json(status: number, value: unknown, headers: Record<string, string> = {}): TokenResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(value),
  }
}

/** Gestionnaire indépendant de HTTP : une requête décrite → une réponse décrite (testé sans serveur). */
export function createTokenHandler(config: TokenServerConfig | null, options: TokenHandlerOptions = {}) {
  const issue = options.issue ?? createDelegatedToken
  const now = options.now ?? Date.now
  const limiters: Record<PublicPurpose, RateLimiter> | null = config?.rateLimits
    ? {
        read: createRateLimiter(config.rateLimits.read, now),
        upload: createRateLimiter(config.rateLimits.upload, now),
      }
    : null

  return async function handle(request: TokenRequest): Promise<TokenResponse> {
    if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' }, { allow: 'POST' })
    if (!config) return json(503, { error: 'NOT_CONFIGURED', missing: options.missing ?? [] })
    if (!request.origin || normalizeOrigin(request.origin) !== config.origin) return json(403, { error: 'ORIGIN_NOT_ALLOWED' })
    const purpose = parsePurpose(request.body)
    if (!purpose || (purpose === 'manage' && !config.manage)) return json(400, { error: 'INVALID_PURPOSE' })

    const verdict = purpose === 'manage' ? null : limiters?.[purpose].take(request.address)
    if (verdict && !verdict.allowed) {
      return json(429, { error: 'RATE_LIMITED', retryAfter: verdict.retryAfter }, { 'retry-after': String(verdict.retryAfter) })
    }

    try {
      const token = await issue({
        baseUrl: config.baseUrl,
        projectId: config.projectId,
        secretKey: config.secretKey,
        scopes: SCOPES[purpose],
        expiresIn: TOKEN_LIFETIME_SECONDS,
        subject: 'playground',
        origin: config.origin,
        ...(purpose !== 'read'
          ? { upload: { maxFiles: config.uploadMaxFiles, maxSize: config.uploadMaxSize, ...(config.uploadFolderId ? { folderId: config.uploadFolderId } : {}) } }
          : {}),
      })
      return json(201, token)
    }
    catch (error) {
      // Erreur du core (clé révoquée, origine non autorisée…) ou réseau (démo en cours de remise à zéro) :
      // le code seulement, jamais la requête envoyée (elle contient la clé secrète).
      if (isSurgeApiError(error)) return json(error.status >= 400 && error.status < 600 ? error.status : 502, { error: error.code })
      return json(502, { error: 'UPSTREAM_ERROR' })
    }
  }
}

/** Corps de la requête, borné à 1 Kio (au-delà : rejeté). */
async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Adaptateur Node (`node:http` et intergiciels de Vite) : `(request, response) => Promise<void>`. */
export function nodeTokenMiddleware(config: TokenServerConfig | null, options: TokenHandlerOptions = {}) {
  const handle = createTokenHandler(config, options)
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = request.method === 'POST' ? await readBody(request) : ''
    const result = body === null
      ? json(413, { error: 'BODY_TOO_LARGE' })
      : await handle({
          method: request.method ?? 'GET',
          origin: request.headers.origin,
          address: clientAddress(request.socket.remoteAddress, request.headers['x-forwarded-for']),
          body,
        })
    response.writeHead(result.status, result.headers)
    response.end(result.body)
  }
}
