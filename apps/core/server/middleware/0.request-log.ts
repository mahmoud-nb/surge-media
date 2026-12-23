import { Socket } from 'node:net'
import { apiCallerKey } from '../lib/analytics/api'
import { log, logSettings } from '../lib/log'
import { requestArea } from '../lib/metrics/format'
import { mediaIdOf } from '../lib/tracing/http'
import { runInSpan } from '../lib/tracing/tracer'

/**
 * Journal des requêtes (NUXT_LOG_REQUESTS : `off` par défaut, `errors` ou `all`) : une ligne à la fermeture de la
 * réponse. La route est son gabarit (`/api/v1/projects/:projectId/media`), jamais l'adresse reçue, qui peut porter la
 * signature d'un lien privé ou un jeton. Ni adresse IP ni navigateur : données personnelles, déjà dans le journal du
 * mandataire inverse. Sondes (`/api/health`, `/metrics`) : seulement en échec. Appels internes (données d'une page
 * rendue par le serveur) et fichiers de l'interface (`/_nuxt/…`, servis avant) : jamais.
 */

const PROBES = new Set(['/api/health', '/metrics'])

export default defineEventHandler((event) => {
  const { requests } = logSettings()
  if (requests === 'off') return
  const path = event.path.split('?')[0]!
  const { req, res } = event.node
  // Appel interne de Nitro (`localFetch`) : aucune connexion réelle.
  if (!(req.socket instanceof Socket)) return
  const started = performance.now()
  const sentBefore = req.socket.bytesWritten
  res.once('close', () => {
    const status = res.statusCode
    const failed = status >= 500 || status === 429
    if (!failed && (requests === 'errors' || PROBES.has(path))) return
    const area = requestArea(path)
    // Hors du contexte de la requête : la trace est reprise de l'événement.
    runInSpan(event.context.tracingSpan, () => log[failed ? 'warn' : 'info']('http.request', {
      method: event.method,
      route: (event.context.matchedRoute as { path?: string } | undefined)?.path ?? '-',
      area,
      status,
      durationMs: Math.round((performance.now() - started) * 10) / 10,
      // Octets écrits sur la connexion, en-têtes compris.
      bytes: req.socket.bytesWritten - sentBefore,
      aborted: res.writableFinished ? undefined : true,
      requestId: event.context.requestId,
      projectId: event.context.apiProjectId,
      mediaId: area === 'delivery' ? mediaIdOf(path) : undefined,
      credential: area === 'api' ? apiCallerKey(event.context.apiPrincipal ?? event.context.apiCaller) : undefined,
    }))
  })
})
