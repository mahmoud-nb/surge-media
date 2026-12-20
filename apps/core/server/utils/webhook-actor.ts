import type { H3Event } from 'h3'
import { SYSTEM_ACTOR, type WebhookActor } from '#shared/utils/webhooks'

/**
 * Auteur des écritures d'une requête, pour les webhooks (`data.actor`) : identifiant de l'API v1 (émetteur et sujet
 * d'un jeton délégué) posé par le middleware, sinon compte de la session d'administration, sinon système.
 */
export function requestActor(event: H3Event): WebhookActor {
  const principal = event.context.apiPrincipal
  if (principal) {
    const subject = principal.delegated?.subject
    return subject ? { type: 'credential', id: principal.credential.id, subject } : { type: 'credential', id: principal.credential.id }
  }
  const user = event.context.authUser as { id: string } | undefined
  return user ? { type: 'user', id: user.id } : SYSTEM_ACTOR
}
