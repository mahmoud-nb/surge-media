/**
 * Fournisseurs de base de données supportés par SurgeMedia.
 *
 * Module partagé (sans dépendance) entre le serveur Nitro, `prisma.config.ts`,
 * la CLI `surge-media` et les scripts de maintenance : c'est la source de vérité
 * unique pour la liste des fournisseurs et leurs URLs.
 */

export const DATABASE_PROVIDERS = ['sqlite', 'postgresql', 'mysql'] as const

export type DatabaseProvider = (typeof DATABASE_PROVIDERS)[number]

export const DEFAULT_DATABASE_PROVIDER: DatabaseProvider = 'sqlite'

/** Base SQLite par défaut, relative au dossier du package core. */
export const DEFAULT_SQLITE_URL = 'file:./data/surge-media.db'

/** Schémas d'URL acceptés pour chaque fournisseur (MariaDB utilise le fournisseur `mysql` et une URL mysql://). */
export const DATABASE_URL_SCHEMES: Record<DatabaseProvider, readonly string[]> = {
  sqlite: ['file:'],
  postgresql: ['postgresql:', 'postgres:'],
  mysql: ['mysql:'],
}

/** Exemples d'URL proposés par la CLI. */
export const DATABASE_URL_EXAMPLES: Record<DatabaseProvider, string> = {
  sqlite: DEFAULT_SQLITE_URL,
  postgresql: 'postgresql://surge:password@localhost:5432/surge_media',
  mysql: 'mysql://surge:password@localhost:3306/surge_media',
}

export function isDatabaseProvider(value: unknown): value is DatabaseProvider {
  return typeof value === 'string' && (DATABASE_PROVIDERS as readonly string[]).includes(value)
}

/** Déduit le fournisseur à partir du schéma de l'URL (`undefined` si inconnu). */
export function detectDatabaseProvider(url: string): DatabaseProvider | undefined {
  const scheme = url.trim().toLowerCase()
  return DATABASE_PROVIDERS.find(provider =>
    DATABASE_URL_SCHEMES[provider].some(prefix => scheme.startsWith(prefix)),
  )
}

/**
 * Lit la configuration base de données depuis l'environnement
 * (`DATABASE_PROVIDER`, `DATABASE_URL`) en appliquant les valeurs par défaut SQLite.
 */
export function readDatabaseEnv(env: Record<string, string | undefined> = process.env): {
  provider: DatabaseProvider
  url: string
} {
  const provider = env.DATABASE_PROVIDER?.trim() || DEFAULT_DATABASE_PROVIDER
  if (!isDatabaseProvider(provider)) {
    throw new Error(
      `DATABASE_PROVIDER="${provider}" n'est pas supporté (valeurs possibles : ${DATABASE_PROVIDERS.join(', ')}).`,
    )
  }
  const url = env.DATABASE_URL?.trim() || (provider === 'sqlite' ? DEFAULT_SQLITE_URL : '')
  if (!url) {
    throw new Error(`DATABASE_URL est requis pour le fournisseur "${provider}".`)
  }
  const detected = detectDatabaseProvider(url)
  if (detected !== provider) {
    throw new Error(
      `DATABASE_URL ne correspond pas à DATABASE_PROVIDER="${provider}" `
      + `(schéma attendu : ${DATABASE_URL_SCHEMES[provider].join(' ou ')}).`,
    )
  }
  return { provider, url }
}

/** Chemin du fichier SQLite d'une URL `file:` (relatif ou absolu, sans paramètres). */
export function sqliteFilePath(url: string): string {
  return url.trim().replace(/^file:(\/\/)?/, '').split('?')[0]!
}

/**
 * Première instruction de chaque connexion MySQL/MariaDB : coupe innodb_snapshot_isolation pour la session.
 * Active par défaut depuis MariaDB 11.6.2, cette option refuse (erreur 1020, « Record has changed since last
 * read ») d'écrire une ligne modifiée par une autre connexion depuis la première lecture de la transaction ; or
 * Prisma enveloppe update et upsert dans une transaction. Le code du core compte sur le comportement de MySQL et
 * des MariaDB antérieures : l'écriture attend le verrou, puis s'applique à la dernière version de la ligne
 * (updateMany conditionnels, increment).
 *
 * Seule MariaDB 11.6.2 et plus exécute le commentaire « M!110602 » ; ailleurs, où la variable peut manquer, il ne
 * reste qu'une affectation sans effet (un commentaire seul serait une requête vide, refusée). Tabulations et non
 * espaces : l'adaptateur Prisma réécrit les paramètres de l'URL, un espace y devient « + » que le pilote garde.
 */
export const MYSQL_SESSION_SQL = 'SET\t@surge_media=NULL\t/*M!110602,SESSION\tinnodb_snapshot_isolation=OFF*/'

/**
 * URL de connexion MySQL/MariaDB pour le pilote mariadb (serveur et CLI). Deux options y sont ajoutées, sauf si l'URL
 * les donne déjà ; les autres paramètres restent tels quels.
 *   - initSql=MYSQL_SESSION_SQL, exécutée à l'ouverture de chaque connexion du pool.
 *   - allowPublicKeyRetrieval=true, sans TLS seulement : MySQL 8 chiffre alors le mot de passe avec sa clé RSA, que le
 *     pilote refuse par défaut de demander. Le moteur de migration la demande toujours, et MySQL garde ensuite le compte
 *     en mémoire : la connexion marchait donc au démarrage, puis plus jamais après un redémarrage de MySQL
 *     (ER_CANNOT_RETRIEVE_RSA_KEY) jusqu'à celui de SurgeMedia.
 */
export function mysqlConnectionUrl(url: string): string {
  const params = connectionParams(url)
  const added: string[] = []
  if (!params.has('ssl', 'true') && !params.has('allowPublicKeyRetrieval')) added.push('allowPublicKeyRetrieval=true')
  if (!params.has('initSql')) added.push(`initSql=${encodeURIComponent(MYSQL_SESSION_SQL)}`)
  return added.length === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}${added.join('&')}`
}

// ─── TLS des migrations ──────────────────────────────────────────────────────

/** Paramètres de l'URL, sans toucher au reste (un mot de passe peut contenir des caractères que URL réécrirait). */
function connectionParams(url: string): URLSearchParams {
  return new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '')
}

/**
 * Contrôle du certificat fait par le pilote du serveur pour ces paramètres, dans les mots du moteur de migration
 * (`sslaccept`) ; null : l'URL ne demande pas de TLS. Règles de pg-connection-string et du pilote mariadb.
 */
function requestedTls(provider: DatabaseProvider, params: URLSearchParams): 'strict' | 'accept_invalid_certs' | null {
  if (provider === 'sqlite') return null
  if (provider === 'mysql') return params.has('ssl', 'true') ? 'strict' : null

  const mode = params.get('sslmode')
  const asked = mode || params.has('ssl', 'true') || params.has('ssl', '1') || params.has('sslnegotiation', 'direct')
    || ['sslrootcert', 'sslcert', 'sslkey'].some(name => params.get(name))
  if (!asked || mode === 'disable') return null
  if (mode === 'no-verify') return 'accept_invalid_certs'
  // Règles de libpq, sur demande : seul verify-full contrôle aussi le nom d'hôte, ce que `strict` exige.
  if (params.has('uselibpqcompat', 'true') && mode && mode !== 'verify-full') return 'accept_invalid_certs'
  return 'strict'
}

/**
 * URL et fichier d'autorité pour le moteur de migration de Prisma (prisma.config.ts) : la même exigence de TLS que le
 * serveur. Le moteur a ses propres paramètres et ignore en silence ceux du pilote : avec `ssl=true` (MySQL, MariaDB), il
 * passait en clair ; avec `sslmode=verify-full` (PostgreSQL), il acceptait tout certificat, et même une base sans TLS.
 * Un `sslaccept` déjà présent est gardé. Sans TLS demandé, rien ne change.
 */
export function migrationConnection(provider: DatabaseProvider, url: string, env: Record<string, string | undefined> = process.env): {
  url: string
  /** Valeur de SSL_CERT_FILE : le moteur (OpenSSL) ne lit ni NODE_EXTRA_CA_CERTS, ni `sslrootcert`. */
  caFile?: string
} {
  const params = connectionParams(url)
  const tls = requestedTls(provider, params)
  if (!tls) return { url }
  if (provider === 'postgresql') params.set('sslmode', 'require')
  if (!params.has('sslaccept')) params.set('sslaccept', tls)
  const caFile = params.get('sslrootcert') || env.SSL_CERT_FILE || env.NODE_EXTRA_CA_CERTS
  return { url: `${url.split('?')[0]}?${params}`, ...(caFile ? { caFile } : {}) }
}
