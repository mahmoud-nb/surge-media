import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Signature des webhooks au format Standard Webhooks 1.0 (.claude/architecture-webhooks.md § 6, WH2, WH8, WH9) :
 *   - secret `whsec_<base64>` de 32 octets aléatoires, un par destination ;
 *   - `webhook-signature` = `v1,<base64(HMAC-SHA256(secret, "<webhook-id>.<webhook-timestamp>.<corps>"))>`, plusieurs
 *     valeurs séparées par une espace pendant une rotation (nouveau secret d'abord).
 * Fonctions pures, testées avec les vecteurs de la spécification (tests/webhooks.test.ts).
 */

export const WEBHOOK_SECRET_PREFIX = 'whsec_'
const SECRET_BYTES = 32

/** Nouveau secret de destination, montré une seule fois. */
export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString('base64')}`
}

/** Octets d'un secret `whsec_…` (préfixe facultatif, comme les bibliothèques du standard). */
export function webhookSecretBytes(secret: string): Buffer {
  const encoded = secret.startsWith(WEBHOOK_SECRET_PREFIX) ? secret.slice(WEBHOOK_SECRET_PREFIX.length) : secret
  return Buffer.from(encoded, 'base64')
}

/** Signature `v1` d'un message avec un secret. */
export function webhookSignature(id: string, timestamp: number, body: string, secret: string): string {
  const mac = createHmac('sha256', webhookSecretBytes(secret)).update(`${id}.${timestamp}.${body}`).digest('base64')
  return `v1,${mac}`
}

/** Valeur de l'en-tête `webhook-signature` : une signature par secret valable (nouveau secret d'abord). */
export function signWebhook(id: string, timestamp: number, body: string, secrets: readonly string[]): string {
  return secrets.map(secret => webhookSignature(id, timestamp, body, secret)).join(' ')
}

/**
 * Vérification d'un en-tête `webhook-signature` (au moins une valeur `v1` juste, comparaison à temps constant).
 * Sert aux tests et à l'envoi de test ; les consommateurs utilisent `verifyWebhook` de `@surge-media/client/server`.
 */
export function webhookSignatureMatches(id: string, timestamp: number, body: string, header: string, secret: string): boolean {
  const expected = Buffer.from(webhookSignature(id, timestamp, body, secret))
  return header.split(' ').some((value) => {
    const candidate = Buffer.from(value)
    return candidate.length === expected.length && timingSafeEqual(candidate, expected)
  })
}
