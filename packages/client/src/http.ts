import type { Credential } from './credentials'
import { errorFromBody, errorFromResponse, SurgeApiError } from './errors'
import { type MultipartRequest, sendMultipart } from './upload/request'

export type QueryValue = string | number | boolean | null | undefined
export type Query = Record<string, QueryValue>

export interface RequestOptions {
  signal?: AbortSignal
}

/** Méthodes d'écriture des appels JSON. */
export type WriteMethod = 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export interface HttpClient {
  /** Lecture JSON (GET), revalidée par ETag : une réponse 304 rend la copie gardée. */
  get: <T>(path: string, query?: Query, options?: RequestOptions) => Promise<T>
  /** Écriture JSON ; `undefined` pour une réponse sans contenu (204). Jamais réessayée, sauf jeton expiré. */
  send: <T>(method: WriteMethod, path: string, body?: unknown, options?: RequestOptions & { query?: Query }) => Promise<T>
  /** Envoi d'un fichier (`multipart/form-data`) avec progression ; réponse JSON. */
  upload: <T>(path: string, request: MultipartRequest) => Promise<T>
}

export interface HttpOptions {
  /** Base de l'API (`https://media.example.com/api/v1`). */
  apiBaseUrl: string
  credential: Credential
  fetch: typeof fetch
  /** Nombre de réponses gardées pour la revalidation par ETag (200 par défaut). */
  cacheSize?: number
}

/** Chaîne de requête : valeurs absentes ignorées, booléens en `true` / `false`. */
export function queryString(query: Query = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Appels HTTP de l'API v1 : en-tête `Authorization` de l'identifiant, cache ETag des lectures (par accès :
 * deux identifiants ne partagent jamais une réponse), erreurs converties en `SurgeApiError`, un seul
 * nouvel essai après un 401 `TOKEN_EXPIRED` d'un jeton renouvelable. Pas d'autre nouvel essai
 * automatique : `retryAfter` de l'erreur indique quand recommencer.
 */
export function createHttpClient(options: HttpOptions): HttpClient {
  const { apiBaseUrl, credential } = options
  const fetchImpl = options.fetch
  const cacheSize = options.cacheSize ?? 200
  const cache = new Map<string, { etag: string, body: unknown }>()

  function remember(key: string, etag: string, body: unknown): void {
    cache.delete(key)
    cache.set(key, { etag, body })
    while (cache.size > cacheSize) cache.delete(cache.keys().next().value!)
  }

  async function request(url: string, init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }): Promise<Response> {
    const authorization = await credential.authorization()
    const headers: Record<string, string> = { Accept: 'application/json', ...(authorization ? { Authorization: authorization } : {}), ...init.headers }
    try {
      return await fetchImpl(url, { ...init, headers })
    }
    catch (error) {
      if (isAbort(error)) throw error
      throw new SurgeApiError({ status: 0, code: 'NETWORK_ERROR', detail: error instanceof Error ? error.message : null, cause: error })
    }
  }

  return {
    async get<T>(path: string, query?: Query, requestOptions: RequestOptions = {}): Promise<T> {
      const url = `${apiBaseUrl}${path}${queryString(query)}`
      for (let attempt = 0; ; attempt++) {
        const cacheKey = `${credential.identity()} ${url}`
        const known = cache.get(cacheKey)
        const response = await request(url, { method: 'GET', headers: known ? { 'If-None-Match': known.etag } : {}, signal: requestOptions.signal })
        if (response.status === 304) {
          const cached = cache.get(cacheKey)
          if (cached) {
            remember(cacheKey, cached.etag, cached.body)
            return cached.body as T
          }
        }
        if (!response.ok) {
          const error = await errorFromResponse(response)
          if (error.code === 'TOKEN_EXPIRED' && credential.kind === 'delegated' && attempt === 0) {
            credential.invalidate()
            continue
          }
          throw error
        }
        const body = await response.json() as T
        const etag = response.headers.get('etag')
        if (etag) remember(cacheKey, etag, body)
        return body
      }
    },

    async send<T>(method: WriteMethod, path: string, body?: unknown, requestOptions: RequestOptions & { query?: Query } = {}): Promise<T> {
      const url = `${apiBaseUrl}${path}${queryString(requestOptions.query)}`
      for (let attempt = 0; ; attempt++) {
        const response = await request(url, {
          method,
          signal: requestOptions.signal,
          ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
        })
        if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T
        const error = await errorFromResponse(response)
        // Refusé avant toute écriture : seul cas où recommencer ne peut rien faire deux fois.
        if (error.code === 'TOKEN_EXPIRED' && credential.kind === 'delegated' && attempt === 0) {
          credential.invalidate()
          continue
        }
        throw error
      }
    },

    async upload<T>(path: string, request: MultipartRequest): Promise<T> {
      const url = `${apiBaseUrl}${path}`
      for (let attempt = 0; ; attempt++) {
        const headers: Record<string, string> = { Accept: 'application/json' }
        const authorization = await credential.authorization()
        if (authorization) headers.Authorization = authorization
        const response = await sendMultipart(fetchImpl, url, headers, request)
        if (response.status >= 200 && response.status < 300) return response.body as T
        const error = errorFromBody(response.status, response.body, response.header)
        // Jeton expiré entre sa lecture et l'arrivée de la requête : refusé avant la lecture du fichier,
        // un seul nouvel essai avec un jeton renouvelé (la progression repart de zéro).
        if (error.code === 'TOKEN_EXPIRED' && credential.kind === 'delegated' && attempt === 0) {
          credential.invalidate()
          continue
        }
        throw error
      }
    },
  }
}
