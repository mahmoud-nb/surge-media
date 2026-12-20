import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Chiffrement des secrets stockés en base (double authentification, webhooks) : AES-256-GCM, clé de 32 octets
 * dérivée par HKDF-SHA256 de NUXT_MFA_ENCRYPTION_KEY avec un contexte propre à chaque usage
 * (`surge-media/mfa/v1`, `surge-media/webhooks/v1`), identifiant de la ligne en données associées (un secret recopié
 * sur une autre ligne ne se déchiffre pas). Format stocké : `v1.<iv>.<tag>.<chiffré>` en base64url — le préfixe de
 * version permettra une rotation. Fonctions pures (la clé est passée en paramètre), testées (tests/mfa.test.ts,
 * tests/webhooks.test.ts).
 *
 * La variable garde son nom historique (la renommer casserait les installations) : elle est la « clé de chiffrement
 * des secrets stockés en base ».
 */

const VERSION = 'v1'
const IV_BYTES = 12
/** Longueur minimale de la clé configurée (init et l'image Docker en génèrent 43 : 32 octets en base64url). */
export const SECRET_KEY_MIN_LENGTH = 32

/** Clé absente, trop courte, ou secret qui ne se déchiffre pas avec elle (clé changée, donnée altérée). */
export class SecretBoxError extends Error {
  constructor(readonly reason: 'missing-key' | 'weak-key' | 'malformed' | 'undecryptable') {
    super(`Secret box: ${reason}`)
    this.name = 'SecretBoxError'
  }
}

function deriveKey(keyMaterial: string | undefined, context: string): Buffer {
  if (!keyMaterial) throw new SecretBoxError('missing-key')
  if (keyMaterial.length < SECRET_KEY_MIN_LENGTH) throw new SecretBoxError('weak-key')
  return Buffer.from(hkdfSync('sha256', keyMaterial, Buffer.alloc(0), context, 32))
}

/** Chiffre un secret pour une ligne (`aad` : son identifiant) dans un contexte d'usage. */
export function sealSecret(secret: Uint8Array, aad: string, keyMaterial: string | undefined, context: string): string {
  const key = deriveKey(keyMaterial, context)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(aad))
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv, tag, encrypted].map(part => typeof part === 'string' ? part : part.toString('base64url')).join('.')
}

/** Déchiffre le secret d'une ligne ; `SecretBoxError` si la clé manque ou ne convient pas. */
export function openSecret(sealed: string, aad: string, keyMaterial: string | undefined, context: string): Buffer {
  const key = deriveKey(keyMaterial, context)
  const parts = sealed.split('.')
  if (parts.length !== 4 || parts[0] !== VERSION) throw new SecretBoxError('malformed')
  const [iv, tag, encrypted] = parts.slice(1).map(part => Buffer.from(part, 'base64url')) as [Buffer, Buffer, Buffer]
  if (iv.length !== IV_BYTES || tag.length !== 16) throw new SecretBoxError('malformed')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(aad))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(encrypted), decipher.final()])
  }
  catch {
    throw new SecretBoxError('undecryptable')
  }
}
