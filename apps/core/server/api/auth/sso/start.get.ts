import { ssoStartQuerySchema } from '#shared/schemas/sso'
import type { SsoErrorCode } from '#shared/utils/sso'
import { clientRateKey } from '../../../lib/http/client-ip'

// Un départ ne coûte rien au fournisseur (découverte gardée en mémoire) ; large, une entreprise partage une adresse IP.
const starts = createRateLimiter({ max: 200, windowMs: 5 * 60_000 })

/**
 * GET /api/auth/sso/start — ?purpose=login|confirm&redirect=/admin/…&trustDevice=true&switchAccount=true : pose le cookie
 * du parcours et envoie le navigateur chez le fournisseur (302). `switchAccount` : « Utiliser un autre compte ».
 * `confirm` : nouvelle preuve d'identité avant une action sensible, pour le compte connecté, dans une petite fenêtre
 * ouverte par l'administration (jamais depuis un autre site : 403).
 * Un empêchement ramène à la page du parcours avec `?sso=<code>`.
 */
export default defineEventHandler(async (event) => {
  const { purpose, redirect, trustDevice, switchAccount } = await getValidatedQuery(event, query => ssoStartQuerySchema.parse(query))
  const target = safeAdminRedirect(redirect)
  if (purpose === 'confirm' && !['same-origin', 'none', undefined].includes(getRequestHeader(event, 'sec-fetch-site'))) {
    throw createError({ statusCode: 403, statusMessage: 'Cross-origin request blocked' })
  }

  const key = clientRateKey(event)
  if (starts.retryAfter(key) > 0) return sendRedirect(event, ssoResultPath(purpose, 'rate_limited', target))
  starts.hit(key)

  const user = purpose === 'confirm' ? await resolveSession(await getUserSession(event)) : null
  if (purpose === 'confirm' && !user) return sendRedirect(event, ssoResultPath(purpose, 'signed_out'))

  try {
    return await sendRedirect(event, await startSsoFlow(event, purpose, user ? { userId: user.id, trustDevice } : { redirect: target }, switchAccount))
  }
  catch (error) {
    const code = (error as { data?: { code?: SsoErrorCode } }).data?.code
    if (code !== 'SSO_UNAVAILABLE' && code !== 'SSO_PROVIDER_UNREACHABLE') throw error
    return sendRedirect(event, ssoResultPath(purpose, code === 'SSO_UNAVAILABLE' ? 'unavailable' : 'provider_error', target))
  }
})
