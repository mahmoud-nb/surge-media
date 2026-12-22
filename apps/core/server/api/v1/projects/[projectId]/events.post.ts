import { receiveSignal } from '../../../../lib/analytics/signal'
import { sendProblem } from '../../../../lib/api/problem'

defineRouteMeta({
  openAPI: {
    'operationId': 'sendComponentSignal',
    'tags': ['stats'],
    'summary': 'Signal des composants',
    'description': 'Vues et lectures mesurées dans le navigateur par les composants `@surge-media/*` (option `analytics`), par lots envoyés avec `navigator.sendBeacon` : le corps porte l\'identifiant (clé publique `key` ou jeton délégué `token`, du projet), en `text/plain` pour éviter le preflight ; un jeton délégué peut aussi passer par l\'en-tête `Authorization` (`fetch` avec `keepalive`). En-tête `Origin` obligatoire et autorisé pour le projet. Réponse 204 dans tous les cas (rien n\'est révélé) : lot ignoré quand l\'installation ou le projet refuse le signal, identifiant invalide, secret ou d\'un autre projet, projet archivé, ou au-delà de 60 lots par minute par identifiant et adresse IP. Une vue, une lecture et chaque quartile comptent une fois par adresse, média et demi-heure ; le temps lu est borné par la durée du média. Aucune donnée personnelle enregistrée.',
    'security': [],
    'x-errors': ['INVALID_REQUEST'],
    'requestBody': { $ref: '#/components/requestBodies/SignalBatch' },
    'responses': { 204: { 'description': 'Lot reçu (en tout ou partie ignoré, sans le dire).', 'x-i18n': { en: { description: 'Batch received (wholly or partly ignored, without saying so).' } } } },
    'x-i18n': {
      en: {
        summary: 'Component signal',
        description: 'Views and playbacks measured in the browser by the `@surge-media/*` components (`analytics` option), in batches sent with `navigator.sendBeacon`: the body carries the credential (publishable key `key` or delegated token `token`, of the project), as `text/plain` to avoid the preflight; a delegated token can also go in the `Authorization` header (`fetch` with `keepalive`). `Origin` header required and allowed for the project. 204 response in every case (nothing is revealed): batch ignored when the installation or the project refuses the signal, invalid credential, secret or of another project, archived project, or beyond 60 batches per minute per credential and IP address. A view, a playback and each quartile count once per address, media item and half hour; time played is bounded by the media duration. No personal data stored.',
      },
    },
  },
})

/**
 * POST /api/v1/projects/:projectId/events — { key | token, sampleRate?, events: [{ type, mediaId, seconds? }] } en
 * `text/plain` (sendBeacon) ou JSON. Authentifiée ici, pas par le middleware de l'API v1 (identifiant dans le corps).
 * → 204 ; 400 INVALID_REQUEST (corps illisible), 413 BODY_TOO_LARGE (> 16 Kio).
 */
export default defineEventHandler(async (event) => {
  try {
    await receiveSignal(event, getRouterParam(event, 'projectId') ?? '')
  }
  catch (error) {
    return sendProblem(event, error)
  }
  setResponseStatus(event, 204)
  return null
})
