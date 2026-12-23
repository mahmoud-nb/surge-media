import { type AnalyticsOptions, createSurgeAnalytics, type SurgeAnalytics } from './analytics'
import { normalizeBaseUrl } from './base-url'
import { type Credential, delegatedCredential, NO_CREDENTIAL, publishableCredential, type TokenProvider } from './credentials'
import { isSurgeApiError } from './errors'
import { createHttpClient, type HttpClient, type RequestOptions } from './http'
import { errorMessage } from './i18n'
import type { Folder, Me, Media, MediaList, MediaListQuery, Preset, Project, Tag, UploadFields, UploadRules } from './types'
import type { UploadProgress } from './upload/request'

export interface SurgeClientOptions {
  /**
   * Adresse de l'installation SurgeMedia (`NUXT_SITE_URL`), par exemple `https://media.example.com` ;
   * `…/api/v1` est accepté aussi.
   */
  baseUrl: string
  /** Projet dont le client lit les médias. */
  projectId: string
  /** Clé publique (`sm_pk_`) : médias publics, utilisable dans un navigateur. */
  publishableKey?: string
  /**
   * Fournisseur de jetons délégués (`sm_dt_`) émis par le back-end de l'application avec sa clé secrète :
   * appelé au premier besoin, puis avant chaque échéance. Pour les composants, inclure `project:read`.
   */
  getToken?: TokenProvider
  /** Implémentation de `fetch` (par défaut : celle de l'environnement). */
  fetch?: typeof fetch
  /** Langue des messages d'erreur (`fr` par défaut). */
  locale?: string
  /** Durée de mise en cache du projet (politique, formats), en millisecondes : 5 min par défaut. */
  projectTtlMs?: number
  /**
   * Signal des composants (core 0.4.0) : vues et lectures mesurées dans le navigateur, sans cookie ni stockage local,
   * envoyées par lots au serveur. Désactivé par défaut ; `true` ou des options (`sampleRate`, `views`, `playback`,
   * `respectPrivacySignals`). Clé publique ou jeton délégué seulement.
   */
  analytics?: boolean | AnalyticsOptions
}

export interface SurgeClient {
  /** Adresse de l'installation, sans barre finale. */
  readonly baseUrl: string
  readonly apiBaseUrl: string
  readonly projectId: string
  readonly credential: Credential
  /** Signal des composants (option `analytics`) ; inactif par défaut et hors navigateur. */
  readonly analytics: SurgeAnalytics
  /** Identifiant utilisé par l'appel (`GET /me`). */
  me: (options?: RequestOptions) => Promise<Me>
  /** Projet : politique de transformation, formats activés, dimension maximale (mis en cache). */
  project: (options?: RequestOptions & { refresh?: boolean }) => Promise<Project>
  /** Préréglages utilisables dans le projet (intégrés, communs, propres au projet). */
  presets: (options?: RequestOptions) => Promise<Preset[]>
  tags: {
    /**
     * Étiquettes utilisables dans le projet (globales puis du projet) ; leurs `slug` servent au filtre
     * `tags` de `media.list`. Clé publique : seulement si le projet autorise la liste publique.
     */
    list: (options?: RequestOptions & { withCounts?: boolean }) => Promise<Tag[]>
  }
  folders: {
    /**
     * Tous les dossiers du projet, à plat (`buildFolderTree` en fait un arbre) ; avec un jeton limité à un dossier,
     * ses descendants. Portée `media:read` ; jamais avec une clé publique.
     */
    list: (options?: RequestOptions) => Promise<Folder[]>
    /** Crée un dossier, à la racine sans `parentId`. Portée `media:write`, comme les deux suivantes. */
    create: (folder: { name: string, parentId?: string | null }, options?: RequestOptions) => Promise<Folder>
    /** Renomme un dossier (`name`) ou le déplace (`parentId` ; null : à la racine). */
    update: (id: string, changes: { name?: string, parentId?: string | null }, options?: RequestOptions) => Promise<Folder>
    /** Supprime un dossier vide ; `moveContentToParent` remonte d'abord ses médias et sous-dossiers dans son parent. */
    remove: (id: string, options?: RequestOptions & { moveContentToParent?: boolean }) => Promise<void>
  }
  /**
   * Règles d'envoi effectives de l'identifiant (types acceptés et leur taille maximale, envois restants,
   * choix imposés) ; null sans la portée `media:upload`. Toujours relues (envois restants).
   */
  uploadRules: (options?: RequestOptions) => Promise<UploadRules | null>
  media: {
    get: (id: string, options?: RequestOptions) => Promise<Media>
    list: (query?: MediaListQuery, options?: RequestOptions) => Promise<MediaList>
    /** Médias par identifiants (par lots de 100), dans l'ordre demandé ; les introuvables sont absents. */
    getMany: (ids: readonly string[], options?: RequestOptions) => Promise<Media[]>
    /** Tous les médias d'une requête, page après page (curseur). */
    iterate: (query?: Omit<MediaListQuery, 'cursor'>, options?: RequestOptions) => AsyncGenerator<Media, void, undefined>
    /**
     * Envoie un fichier (image ou vidéo) : nouveau média du projet, `public` par défaut. Portée
     * `media:upload` ; un jeton délégué impose ses contraintes (types, taille, nombre, visibilité, dossier).
     */
    upload: (file: Blob, fields?: UploadFields, options?: UploadOptions) => Promise<Media>
    /** Image d'affiche d'une vidéo (JPEG, PNG, WebP, AVIF ou GIF, normalisée en JPEG par le serveur). */
    setPoster: (id: string, image: Blob, options?: PosterOptions) => Promise<Media>
  }
  /** Message lisible d'une erreur (de l'API ou du réseau), dans la langue du client ou celle demandée. */
  errorMessage: (error: unknown, locale?: string) => string
}

/** Options d'un envoi de fichier. */
export interface UploadOptions extends RequestOptions {
  /** Nom du fichier (par défaut celui du `File`). */
  filename?: string
  /** Avancement de l'envoi (navigateur seulement : XMLHttpRequest). */
  onProgress?: (progress: UploadProgress) => void
}

/** Options d'une affiche de vidéo. */
export interface PosterOptions extends UploadOptions {
  /** Instant de la vidéo représenté, en secondes (image capturée). */
  time?: number
}

const MAX_IDS = 100

export { normalizeBaseUrl }

/**
 * Client de l'API v1 de SurgeMedia pour un projet : lectures avec cache ETag, identifiant (clé publique
 * ou jetons délégués renouvelés), erreurs `SurgeApiError` traduisibles.
 */
export function createSurgeClient(options: SurgeClientOptions): SurgeClient {
  if (!options.projectId) throw new TypeError('createSurgeClient: projectId is required.')
  if (options.publishableKey && options.getToken) throw new TypeError('createSurgeClient: give either publishableKey or getToken, not both.')
  const { baseUrl, apiBaseUrl } = normalizeBaseUrl(options.baseUrl)
  const credential = options.publishableKey
    ? publishableCredential(options.publishableKey)
    : options.getToken ? delegatedCredential(options.getToken) : NO_CREDENTIAL
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis)
  const http: HttpClient = createHttpClient({ apiBaseUrl, credential, fetch: fetchImpl })
  const project = `/projects/${encodeURIComponent(options.projectId)}`
  const projectTtl = options.projectTtlMs ?? 300_000
  let projectCache: { value: Promise<Project>, at: number } | null = null

  async function list(query: MediaListQuery = {}, requestOptions?: RequestOptions): Promise<MediaList> {
    const { kind, tags } = query
    const kinds = typeof kind === 'string' ? kind : kind?.join(',')
    return http.get<MediaList>(`${project}/media`, { ...query, kind: kinds || undefined, tags: tags?.length ? tags.join(',') : undefined }, requestOptions)
  }

  function readProject(requestOptions: RequestOptions & { refresh?: boolean } = {}): Promise<Project> {
    if (!requestOptions.refresh && projectCache && Date.now() - projectCache.at < projectTtl) return projectCache.value
    const value = http.get<Project>(project, undefined, requestOptions)
    const entry = { value, at: Date.now() }
    projectCache = entry
    value.catch(() => {
      if (projectCache === entry) projectCache = null
    })
    return value
  }

  return {
    baseUrl,
    apiBaseUrl,
    projectId: options.projectId,
    credential,
    analytics: createSurgeAnalytics({ apiBaseUrl, projectId: options.projectId, credential, project: () => readProject(), options: options.analytics }),
    me: requestOptions => http.get<Me>('/me', undefined, requestOptions),
    project: readProject,
    presets: async requestOptions => (await http.get<{ items: Preset[] }>(`${project}/presets`, undefined, requestOptions)).items,
    tags: {
      async list(listOptions = {}) {
        const { withCounts, ...requestOptions } = listOptions
        return (await http.get<{ items: Tag[] }>(`${project}/tags`, { withCounts: withCounts || undefined }, requestOptions)).items
      },
    },
    folders: {
      list: async requestOptions => (await http.get<{ items: Folder[] }>(`${project}/folders`, undefined, requestOptions)).items,
      create: (folder, requestOptions) => http.send<Folder>('POST', `${project}/folders`, folder, requestOptions),
      update: (id, changes, requestOptions) => http.send<Folder>('PATCH', `${project}/folders/${encodeURIComponent(id)}`, changes, requestOptions),
      remove: (id, { moveContentToParent, signal } = {}) =>
        http.send<undefined>('DELETE', `${project}/folders/${encodeURIComponent(id)}`, undefined, { signal, query: { content: moveContentToParent ? 'parent' : undefined } }),
    },
    uploadRules: async requestOptions => (await http.get<Me>('/me', undefined, requestOptions)).upload ?? null,
    media: {
      get: (id, requestOptions) => http.get<Media>(`${project}/media/${encodeURIComponent(id)}`, undefined, requestOptions),
      list,
      async getMany(ids, requestOptions) {
        const unique = [...new Set(ids)]
        const found = new Map<string, Media>()
        for (let start = 0; start < unique.length; start += MAX_IDS) {
          const ids = unique.slice(start, start + MAX_IDS).join(',')
          const page = await http.get<MediaList>(`${project}/media`, { ids }, requestOptions)
          for (const media of page.items) found.set(media.id, media)
        }
        return ids.map(id => found.get(id)).filter((media): media is Media => media !== undefined)
      },
      async* iterate(query = {}, requestOptions) {
        let cursor: string | undefined
        do {
          const page = await list({ ...query, cursor }, requestOptions)
          yield* page.items
          cursor = page.nextCursor ?? undefined
        } while (cursor)
      },
      upload(file, fields = {}, uploadOptions = {}) {
        return http.upload<Media>(`${project}/media`, {
          method: 'POST',
          fields: { title: fields.title, altText: fields.altText, visibility: fields.visibility, folderId: fields.folderId, tags: fields.tags?.length ? fields.tags.join(',') : undefined },
          file,
          filename: uploadOptions.filename,
          signal: uploadOptions.signal,
          onProgress: uploadOptions.onProgress,
        })
      },
      setPoster(id, image, posterOptions = {}) {
        return http.upload<Media>(`${project}/media/${encodeURIComponent(id)}/poster`, {
          method: 'PUT',
          fields: { time: posterOptions.time === undefined ? undefined : String(Math.round(posterOptions.time * 1000) / 1000) },
          file: image,
          filename: posterOptions.filename ?? 'poster.jpg',
          signal: posterOptions.signal,
          onProgress: posterOptions.onProgress,
        })
      },
    },
    errorMessage(error, locale) {
      return isSurgeApiError(error) ? error.localizedMessage(locale ?? options.locale) : errorMessage('UNKNOWN', locale ?? options.locale)
    },
  }
}
