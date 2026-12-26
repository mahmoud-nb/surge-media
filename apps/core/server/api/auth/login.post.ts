import type { H3Event } from 'h3'
import { loginSchema } from '#shared/schemas/auth'
import type { User } from '../../generated/prisma/client'
import { clientRateKey } from '../../lib/http/client-ip'
import { log } from '../../lib/log'

// Échecs comptés par adresse e-mail (anti force brute ciblée) et par IP (anti balayage ; IPv6 : par réseau /64).
// Essai réservé avant la vérification du mot de passe : une rafale d'essais simultanés ne dépasse pas la limite.
const WINDOW_MS = 15 * 60_000
const failuresByEmail = createRateLimiter({ max: 5, windowMs: WINDOW_MS })
const failuresByIp = createRateLimiter({ max: 50, windowMs: WINDOW_MS })

function tooManyAttempts(event: H3Event, retryAfter: number) {
  setResponseHeader(event, 'Retry-After', retryAfter)
  return createError({ statusCode: 429, statusMessage: 'Too Many Requests' })
}

async function authenticate(event: H3Event, email: string, password: string): Promise<User | null> {
  const prisma = await usePrisma()
  const user = await prisma.user.findUnique({ where: { email } })

  if (!user) {
    const admin = await authenticateBootstrapAdmin(event, email, password)
    return admin ?? verifyDummyPassword(password).then(() => null)
  }
  if (!user.isActive || !user.passwordHash) {
    return verifyDummyPassword(password).then(() => null)
  }
  // Mot de passe réservé aux comptes de secours (SSO) : même réponse et même durée qu'un mauvais mot de passe.
  if (!await passwordLoginAllowed(event, user)) {
    return verifyDummyPassword(password).then(() => null)
  }
  return (await verifyUserPassword(user.passwordHash, password)) ? user : null
}

/**
 * POST /api/auth/login — { email, password } → ouvre une session d'administration, ou demande le second
 * facteur (server/utils/mfa.ts) : 200 { user } (session ouverte) · 200 { mfa: 'code' } (code de
 * l'application ou de secours à donner : POST /api/auth/mfa/verify) · 200 { mfa: 'setup' } (la politique
 * exige la double authentification : configurer l'application, POST /api/auth/mfa/setup puis enable).
 * 400 données invalides · 401 identifiants refusés (message volontairement générique)
 * · 429 trop de tentatives (en-tête Retry-After).
 */
export default defineEventHandler(async (event) => {
  const { email, password } = await readValidatedBody(event, body => loginSchema.parse(body))
  const ip = clientRateKey(event)

  const emailWait = await failuresByEmail.begin(email)
  if (emailWait > 0) throw tooManyAttempts(event, emailWait)
  const ipWait = await failuresByIp.begin(ip)
  if (ipWait > 0) {
    failuresByEmail.end(email, false)
    throw tooManyAttempts(event, ipWait)
  }

  let user: User | null
  let failed = false
  try {
    user = await authenticate(event, email, password)
    failed = !user
  }
  finally {
    // Erreur du serveur pendant la vérification : essai rendu, pas compté.
    failuresByEmail.end(email, failed)
    failuresByIp.end(ip, failed)
  }
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Invalid credentials' })

  failuresByEmail.reset(email)
  // Démo : visites comptées dans le journal du serveur, sans traceur (rôle seulement, ni adresse ni IP).
  if (useDemo().enabled && await isDemoReferenceItem(user.createdAt)) log.info('demo.login', { userRole: user.role })
  return continueLogin(event, user)
})
