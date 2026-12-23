import { Socket } from 'node:net'
import type { H3Event } from 'h3'
import { apiCallerKey } from '../analytics/api'
import { requestArea } from '../metrics/format'
import type { TracingSettings } from './settings'
import { currentSpan, endTrace, parseTraceparent, runInSpan, type Span, SPAN_KIND, startTrace, tracingActive, withSpan } from './tracer'

/**
 * Requêtes HTTP tracées (§ 4.2, § 4.4) : l'opération racine s'ouvre avant tout intergiciel et se termine à la fermeture
 * de la réponse. Nommée par le gabarit de la route (`GET /api/v1/projects/:projectId/media`), jamais par l'adresse.
 *
 *   - `/m/` : tirage **avant** d'ouvrir la trace (une requête non retenue ne coûte que ce tirage) ; une réponse 5xx
 *     ouvre alors la sienne après coup, sans étapes ;
 *   - reste : trace ouverte pour chaque requête, gardée à la fin si elle a échoué, si elle est lente ou si elle est tirée ;
 *   - sondes (`/api/health`, `/metrics`) : gardées seulement en échec ou lentes. Fichiers de l'interface : jamais ;
 *   - appel interne de Nitro (données d'une page rendue par le serveur) : étape de la page qui le fait.
 */

declare module 'h3' {
  interface H3EventContext {
    /** Opération racine de la requête, quand elle est tracée. */
    tracingSpan?: Span
    /** Début d'une requête non tracée (`performance.now()`), pour une trace ouverte après une erreur. */
    tracingStart?: number
  }
}

export type RequestTracing = Pick<TracingSettings, 'ratio' | 'deliveryRatio' | 'slowMs' | 'trustParent'>

type Handler = (event: H3Event) => unknown
type RequestArea = ReturnType<typeof requestArea>

const PROBES = new Set(['/api/health', '/metrics'])
let settings: RequestTracing | null = null

function pathOf(event: H3Event): string {
  const { path } = event
  const end = path.indexOf('?')
  return end < 0 ? path : path.slice(0, end)
}

function routeOf(event: H3Event): string | undefined {
  return (event.context.matchedRoute as { path?: string } | undefined)?.path
}

/** Identifiant du média de `/m/<id>/…`. */
export function mediaIdOf(path: string): string | undefined {
  return /^\/m\/([a-z0-9]{8,40})(?:\/|$)/i.exec(path)?.[1]
}

/** Enveloppe le gestionnaire de l'application (h3 le relit à chaque requête). */
export function traceRequests(handler: Handler, options: RequestTracing): Handler {
  settings = options
  return (event) => {
    const path = pathOf(event)
    if (path.startsWith('/_nuxt/')) return handler(event)
    if (!(event.node.req.socket instanceof Socket)) return internalRequest(event, handler)

    const area = requestArea(path)
    const parent = options.trustParent ? parseTraceparent(event.node.req.headers.traceparent as string | undefined) : null
    const ratio = PROBES.has(path) ? 0 : area === 'delivery' ? options.deliveryRatio : options.ratio
    const drawn = parent ? parent.sampled : Math.random() < ratio
    if (area === 'delivery' && !drawn) {
      event.context.tracingStart = performance.now()
      return handler(event)
    }
    const span = openRequest(event, path, area, { parent: parent ?? undefined, drawn })
    return runInSpan(span, () => handler(event))
  }
}

function internalRequest(event: H3Event, handler: Handler): unknown {
  if (!currentSpan()) return handler(event)
  return withSpan(event.method, {}, async (span) => {
    event.context.tracingSpan = span
    try {
      return await handler(event)
    }
    finally {
      const route = routeOf(event)
      if (span && route) span.name = `${event.method} ${route}`
      span?.set({ 'http.request.method': event.method, 'http.route': route, 'http.response.status_code': event.node.res.statusCode })
    }
  })
}

function openRequest(event: H3Event, path: string, area: RequestArea, options: { parent?: { traceId: string, spanId: string }, drawn?: boolean, forced?: boolean, startedAt?: number }): Span {
  const span = startTrace(event.method, {}, { kind: SPAN_KIND.server, ...options })
  event.context.tracingSpan = span
  event.node.res.once('close', () => closeRequest(event, span, path, area))
  return span
}

function closeRequest(event: H3Event, span: Span, path: string, area: RequestArea): void {
  const { res } = event.node
  const status = res.statusCode
  const keep = status >= 500 || performance.now() - span.start >= (settings?.slowMs ?? Infinity)
  endTrace(span, keep, () => describeRequest(event, span, path, area))
}

function describeRequest(event: H3Event, span: Span, path: string, area: RequestArea): void {
  const { res } = event.node
  const status = res.statusCode
  const route = routeOf(event)
  if (route) span.name = `${event.method} ${route}`
  span.set({
    'http.request.method': event.method,
    'http.route': route,
    'http.response.status_code': status,
    'surgemedia.area': area,
    'surgemedia.request.id': event.context.requestId,
    'surgemedia.project.id': event.context.apiProjectId,
    'surgemedia.media.id': area === 'delivery' ? mediaIdOf(path) : undefined,
    'surgemedia.credential': area === 'api' ? apiCallerKey(event.context.apiPrincipal ?? event.context.apiCaller) : undefined,
    'surgemedia.aborted': res.writableFinished ? undefined : true,
  })
  if (status >= 500) {
    span.failed = true
    span.attributes['error.type'] ??= String(status)
  }
}

/**
 * Opération racine vue du gestionnaire d'erreurs, qui s'exécute hors du contexte de la requête : la sienne, ou, pour une
 * erreur 5xx d'une requête non retenue de `/m/`, une trace ouverte après coup.
 */
export function requestSpan(event: H3Event, status: number): Span | undefined {
  const { tracingSpan, tracingStart } = event.context
  if (tracingSpan || status < 500 || tracingStart === undefined || !tracingActive()) return tracingSpan
  const path = pathOf(event)
  return openRequest(event, path, requestArea(path), { forced: true, startedAt: tracingStart })
}
