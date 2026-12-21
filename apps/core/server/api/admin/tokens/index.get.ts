import { readRecentCalls } from '../../../lib/analytics/api-usage'
import { listPersonalTokens } from '../../../lib/credentials/service'

/**
 * GET /api/admin/tokens — jetons personnels de l'utilisateur connecté (permission tokens:personal) ; `recentCalls` :
 * appels des 7 derniers jours (jetons délégués émis compris), null sans statistiques (AN-2).
 */
export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, 'tokens:personal')
  const tokens = await listPersonalTokens(user)
  const calls = await readRecentCalls(tokens.map(token => ({ type: 'PERSONAL' as const, id: token.id })))
  return { tokens: tokens.map(token => ({ ...token, recentCalls: calls ? calls.get(token.id) ?? 0 : null })) }
})
