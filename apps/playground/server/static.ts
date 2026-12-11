import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, resolve, sep } from 'node:path'
import { IMMUTABLE_CACHE, REVALIDATE_CACHE } from './headers'

/**
 * Fichiers construits (`dist/`) servis comme Caddy les sert en production (`deploy/Caddyfile`) : fichier existant,
 * sinon `index.html` (adresses de l'application), sauf sous `/assets/` (un fichier manquant y reste un 404, pour
 * qu'un ancien onglet ne reçoive pas du HTML à la place d'un script). Sert à vérifier en local le site construit
 * avec ses en-têtes (`PLAYGROUND_STATIC_DIR=dist`) ; en production, Caddy s'en charge.
 *
 * Seuls les fichiers trouvés dans `root` au premier appel sont servis (index construit une fois) : aucune valeur de
 * la requête n'atteint le système de fichiers. Après un nouveau build, redémarrer le serveur.
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

/** Fichier d'un chemin d'adresse dans `root`, ou null s'il en sortirait (`..`, chemin absolu, octet nul). */
export function resolveStaticPath(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  }
  catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const base = resolve(root)
  const target = resolve(join(base, decoded))
  return target === base || target.startsWith(base + sep) ? target : null
}

/** Fichiers de `root` (récursif), par chemin d'adresse (`/assets/index-abc.js`). */
async function indexFiles(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(`/${relative(root, path).split(sep).join('/')}`, path)
  }
  return files
}

/** Chemin d'adresse normalisé (`/a/b.js`, `/` pour la racine), ou null s'il sortirait de `root`. */
function urlKey(root: string, urlPath: string): string | null {
  const target = resolveStaticPath(root, urlPath)
  return target === null ? null : `/${relative(root, target).split(sep).join('/')}`
}

/** Gestionnaire `GET` / `HEAD` des fichiers de `root` ; `headers` : en-têtes de sécurité à ajouter. */
export function createStaticHandler(root: string, headers: Record<string, string>) {
  const base = resolve(root)
  let index: Promise<Map<string, string>> | null = null
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const method = request.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { ...headers, 'allow': 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
      response.end('Method Not Allowed')
      return
    }
    const urlPath = (request.url ?? '/').split(/[?#]/)[0] || '/'
    const assets = urlPath.startsWith('/assets/')
    index ??= indexFiles(base)
    const files = await index
    const key = urlKey(base, urlPath)
    const file = (key === null ? undefined : files.get(key) ?? files.get(`${key.replace(/\/$/, '')}/index.html`))
      ?? (assets ? undefined : files.get('/index.html'))
    if (!file) {
      response.writeHead(404, { ...headers, 'content-type': 'text/plain; charset=utf-8', 'cache-control': REVALIDATE_CACHE })
      response.end('Not Found')
      return
    }
    const info = await stat(file)
    response.writeHead(200, {
      ...headers,
      'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': String(info.size),
      'cache-control': assets ? IMMUTABLE_CACHE : REVALIDATE_CACHE,
    })
    if (method === 'HEAD') {
      response.end()
      return
    }
    createReadStream(file).pipe(response)
  }
}
