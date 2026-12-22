import type { H3Error, H3Event } from 'h3'

/**
 * Erreurs de `/m/` en JSON court (`{ statusCode, statusMessage, message, data: { code } }`, la forme déjà rendue à
 * `Accept: application/json`), sans rendre la page d'erreur de Nuxt : une image manquante coûtait ~4 ms de processeur
 * et 19 Ko de HTML que `<img>` ou `<video>` ne montre jamais. Un visiteur qui ouvre l'adresse dans son navigateur
 * (`Accept: text/html`) garde la page d'erreur traduite. Placé devant le gestionnaire de Nuxt (nuxt.config.ts,
 * `nitro:init`) ; ne rien répondre laisse la main au suivant.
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

export default async function deliveryErrorHandler(error: H3Error, event: H3Event, { defaultHandler }: ErrorHandlerTools): Promise<void> {
  if (event.handled || !wantsShortError(event.path, getRequestHeader(event, 'accept'))) return
  const { status, statusText, headers, body } = await defaultHandler(error, event, { json: true })
  setResponseHeaders(event, headers)
  appendResponseHeader(event, 'Vary', 'Accept')
  setResponseStatus(event, status, statusText)
  await send(event, typeof body === 'string' ? body : JSON.stringify(body))
}
