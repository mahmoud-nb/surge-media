import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { IMMUTABLE_CACHE, REVALIDATE_CACHE } from './headers'

/**
 * Fichiers construits (`dist/`) servis comme Caddy les sert en production (`deploy/Caddyfile`) : fichier existant,
 * sinon `index.html` (adresses de l'application), sauf sous `/assets/` (un fichier manquant y reste un 404, pour
 * qu'un ancien onglet ne reçoive pas du HTML à la place d'un script). Sert à vérifier en local le site construit
 * avec ses en-têtes (`PLAYGROUND_STATIC_DIR=dist`) ; en production, Caddy s'en charge.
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

async function fileAt(path: string | null): Promise<string | null> {
  if (!path) return null
  try {
    const info = await stat(path)
    if (info.isFile()) return path
    if (info.isDirectory()) {
      const index = join(path, 'index.html')
      return (await stat(index).catch(() => null))?.isFile() ? index : null
    }
  }
  catch {
    // Absent : null.
  }
  return null
}

/** Gestionnaire `GET` / `HEAD` des fichiers de `root` ; `headers` : en-têtes de sécurité à ajouter. */
export function createStaticHandler(root: string, headers: Record<string, string>) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const method = request.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { ...headers, 'allow': 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
      response.end('Method Not Allowed')
      return
    }
    const urlPath = (request.url ?? '/').split(/[?#]/)[0] || '/'
    const assets = urlPath.startsWith('/assets/')
    const file = await fileAt(resolveStaticPath(root, urlPath))
      ?? (assets ? null : await fileAt(join(resolve(root), 'index.html')))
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
