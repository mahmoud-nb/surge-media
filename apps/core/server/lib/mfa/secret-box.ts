import { openSecret, SECRET_KEY_MIN_LENGTH, SecretBoxError, sealSecret } from '../crypto/secret-box'

/**
 * Chiffrement des secrets TOTP en base (`User.mfaSecret`) : boîte commune des secrets (server/lib/crypto/secret-box.ts),
 * contexte `surge-media/mfa/v1`, identifiant du compte en données associées. Format et clé inchangés depuis la
 * double authentification (étape 29) : les secrets existants se déchiffrent toujours.
 */

const HKDF_INFO = 'surge-media/mfa/v1'
/** Longueur minimale de la clé configurée (init et l'image Docker en génèrent 43 : 32 octets en base64url). */
export const MFA_KEY_MIN_LENGTH = SECRET_KEY_MIN_LENGTH

/** Clé absente, trop courte, ou secret qui ne se déchiffre pas avec elle (clé changée, donnée altérée). */
export class MfaSecretError extends Error {
  constructor(readonly reason: 'missing-key' | 'weak-key' | 'malformed' | 'undecryptable') {
    super(`MFA secret: ${reason}`)
    this.name = 'MfaSecretError'
  }
}

function asMfaError<T>(run: () => T): T {
  try {
    return run()
  }
  catch (error) {
    if (error instanceof SecretBoxError) throw new MfaSecretError(error.reason)
    throw error
  }
}

/** Chiffre un secret pour un compte. */
export function sealMfaSecret(secret: Uint8Array, userId: string, keyMaterial: string | undefined): string {
  return asMfaError(() => sealSecret(secret, userId, keyMaterial, HKDF_INFO))
}

/** Déchiffre le secret d'un compte ; `MfaSecretError` si la clé manque ou ne convient pas. */
export function openMfaSecret(sealed: string, userId: string, keyMaterial: string | undefined): Buffer {
  return asMfaError(() => openSecret(sealed, userId, keyMaterial, HKDF_INFO))
}
