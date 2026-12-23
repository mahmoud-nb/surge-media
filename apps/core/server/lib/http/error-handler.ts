import type { H3Error, H3Event } from 'h3'
import { redactText } from '#shared/redact'
import { log } from '../log'
import { markReported } from '../log/capture'
import { requestArea } from '../metrics/format'
import { requestSpan } from '../tracing/http'
import { runInSpan } from '../tracing/tracer'

/**
 * Erreurs de `/m/` en JSON court (`{ statusCode, statusMessage, message, data: { code } }`, la forme déjà rendue à
 * `Accept: application/json`), sans rendre la page d'erreur de Nuxt : une image manquante coûtait ~4 ms de processeur
 * et 19 Ko de HTML que `<img>` ou `<video>` ne montre jamais. Un visiteur qui ouvre l'adresse dans son navigateur
 * (`Accept: text/html`) garde la page d'erreur traduite. Placé devant le gestionnaire de Nuxt (nuxt.config.ts,
 * `nitro:init`) ; ne rien répondre laisse la main au suivant.
 *
 * Une erreur inattendue y est d'abord écrite dans le journal, sans l'adresse complète que Nitro recopierait (signature
 * d'un lien privé, jeton d'invitation) : sa propre ligne est alors ignorée (server/lib/log/capture.ts).
 */

export interface ErrorHandlerTools {
  defaultHandler: (error: H3Error, event: H3Event, options: { json: boolean }) => ErrorReply | Promise<ErrorReply>
}

interface ErrorReply {
  status: number
  statusText: string
  headers: Record<string, string>
  body: unknown
}

/** Réponse courte pour cette requête ? */
export function wantsShortError(path: string, accept: string | undefined): boolean {
  return path.startsWith('/m/') && !accept?.toLowerCase().includes('text/html')
}

/** Chemin sans chaîne de requête, sans jeton ; pour `/m/`, seulement l'identifiant du média (le reste nomme le fichier). */
export function loggedPath(path: string): string {
  const pathname = path.split('?')[0]!
  const media = /^\/m\/[^/]+(?=\/)/.exec(pathname)?.[0]
  return redactText(media ? `${media}/…` : pathname.slice(0, 200))
}

function reportUnhandled(error: H3Error, event: H3Event): void {
  // En développement, Nuxt met lui-même l'erreur en forme dans le terminal.
  if (import.meta.dev || !(error.unhandled || error.fatal)) return
  const path = loggedPath(event.path)
  log.error('http.unhandled', {
    method: event.method,
    path,
    route: (event.context.matchedRoute as { path?: string } | undefined)?.path,
    area: requestArea(path),
    status: error.statusCode,
    requestId: event.context.requestId,
  }, error)
  markReported(error)
}

export default async function deliveryErrorHandler(error: H3Error, event: H3Event, { defaultHandler }: ErrorHandlerTools): Promise<void> {
  runInSpan(requestSpan(event, error.statusCode), () => reportUnhandled(error, event))
  if (event.handled || !wantsShortError(event.path, getRequestHeader(event, 'accept'))) return
  const { status, statusText, headers, body } = await defaultHandler(error, event, { json: true })
  setResponseHeaders(event, headers)
  appendResponseHeader(event, 'Vary', 'Accept')
  setResponseStatus(event, status, statusText)
  await send(event, typeof body === 'string' ? body : JSON.stringify(body))
}
