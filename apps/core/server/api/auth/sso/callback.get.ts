import { clientRateKey } from '../../../lib/http/client-ip'

// Seuls les échecs comptent, comme pour le mot de passe : chaque retour accepté coûte un appel au fournisseur.
const failures = createRateLimiter({ max: 50, windowMs: 15 * 60_000 })

/**
 * GET /api/auth/sso/callback — retour du fournisseur d'identité (adresse à déclarer chez lui) : contrôle la réponse,
 * termine le parcours commencé dans ce navigateur, puis renvoie (302) vers une adresse sans `code` ni `state`. Un refus
 * donne un code connu (`?sso=<code>`, SSO_RESULT_CODES) ; la raison précise va dans le journal du serveur.
 */
export default defineEventHandler(async (event) => {
  const key = clientRateKey(event)
  if (failures.retryAfter(key) > 0) return sendRedirect(event, ssoResultPath('login', 'rate_limited'))
  const { location, failed } = await finishSsoFlow(event)
  if (failed) failures.hit(key)
  return sendRedirect(event, location)
})
