import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { securityHeaders } from './headers'
import { createStaticHandler } from './static'
import { nodeTokenMiddleware, PUBLIC_RATE_LIMITS, readTokenConfig } from './tokens'

/**
 * Serveur de jetons du playground public (architecture-playground.md, § 5.3 et § 8.1) : `POST /api/token` et
 * `GET /api/health` (Caddy sert les fichiers statiques et relaie `/api/*`). Construit par `pnpm build:server` en un
 * seul fichier (`dist-server/index.mjs`), lancé par PM2 sur le VPS (`deploy/ecosystem.config.cjs`) :
 *
 *   node dist-server/index.mjs        (variables dans l'environnement ou dans un fichier .env du dossier courant)
 *
 * Écoute 127.0.0.1:3300 par défaut (`HOST`, `PLAYGROUND_PORT`) : jamais joignable sans le mandataire.
 *
 * Vérification locale du site construit, sans Caddy : `PLAYGROUND_STATIC_DIR=dist` sert aussi les fichiers, avec
 * les mêmes en-têtes de sécurité que Caddy (`server/headers.ts`, CSP calculée sur `SURGE_BASE_URL`).
 */

const envFile = resolve(process.cwd(), '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const { config, missing } = readTokenConfig(process.env, { rateLimits: PUBLIC_RATE_LIMITS })
const tokens = nodeTokenMiddleware(config, { missing })
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PLAYGROUND_PORT) || 3300
const staticDir = process.env.PLAYGROUND_STATIC_DIR?.trim()
const coreOrigin = originOf(process.env.SURGE_BASE_URL)
const files = staticDir && coreOrigin ? createStaticHandler(resolve(staticDir), securityHeaders(coreOrigin)) : null
const apiHeaders = files && coreOrigin ? securityHeaders(coreOrigin) : {}

function originOf(value: string | undefined): string | null {
  try {
    return value ? new URL(value).origin : null
  }
  catch {
    return null
  }
}

const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0] ?? '/'
  // En production, Caddy ajoute lui-même les en-têtes de sécurité ; en vérification locale, ce serveur les envoie.
  for (const [name, value] of Object.entries(apiHeaders)) response.setHeader(name, value)
  if (path === '/api/token') {
    tokens(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ error: 'INTERNAL_ERROR' }))
    })
    return
  }
  if (path === '/api/health' && (request.method === 'GET' || request.method === 'HEAD')) {
    // Aucun secret ni valeur de configuration : seulement l'état.
    response.writeHead(config ? 200 : 503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    response.end(request.method === 'HEAD' ? undefined : JSON.stringify({ ok: Boolean(config), missing }))
    return
  }
  if (files && !path.startsWith('/api/')) {
    files(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      response.end()
    })
    return
  }
  response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify({ error: 'NOT_FOUND' }))
})

server.listen(port, host, () => {
  const state = config ? '' : ` (non configuré : ${missing.join(', ')})`
  const served = files ? `, fichiers de ${resolve(staticDir!)}` : ''
  console.log(`Playground : serveur de jetons sur http://${host}:${port}${state}${served}`)
})

function stop() {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
