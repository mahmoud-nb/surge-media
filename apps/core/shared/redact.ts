/**
 * Caviardage de texte libre : journaux du serveur (server/lib/log), journal joint à `surge-media diagnose`
 * (cli/lib/diagnose/redact.ts). Fonctions pures, testées (tests/log.test.ts, tests/diagnose.test.ts). Filet de
 * sécurité : ce qui est sensible ne doit déjà pas être écrit.
 */

export const MASK = '****'

export interface RedactRule {
  pattern: RegExp
  /** Remplacement ; `$1` désigne le premier groupe. */
  replace: string
}

/** Identifiants, jetons, signatures et adresses e-mail : jamais utiles dans un journal. */
export const SECRET_RULES: readonly RedactRule[] = [
  // Identifiants dans une URL : schéma://utilisateur:mot-de-passe@hôte
  { pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, replace: `$1${MASK}@` },
  // En-tête d'autorisation
  { pattern: /\b(Bearer|Basic)\s+[\w.~+/=-]+/g, replace: `$1 ${MASK}` },
  // Clés et jetons de SurgeMedia (publiques, secrètes, personnelles, délégués)
  { pattern: /\bsm_(?:sk|pk|pat|dt)_[\w-]+/g, replace: `sm_${MASK}` },
  // Paramètres sensibles d'une URL (liens signés, jetons)
  { pattern: /([?&](?:sig|signature|token|key|exp|code)=)[^&\s"']+/gi, replace: `$1${MASK}` },
  // Lien d'invitation ou de réinitialisation : le jeton est dans le chemin
  { pattern: /(\/password\/)[\w-]{16,}/g, replace: `$1${MASK}` },
  // Cookies de session et d'appareil de confiance
  { pattern: /\b(surge-media-[\w-]+=)[^;\s"']+/g, replace: `$1${MASK}` },
  // Adresses e-mail
  { pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, replace: '[e-mail]' },
]

/** Adresses IP : utiles à l'exploitant dans son journal (« ECONNREFUSED 10.0.0.5:5432 »), retirées d'un rapport envoyé. */
export const ADDRESS_RULES: readonly RedactRule[] = [
  // Adresses IPv4 (y compris ::ffff:1.2.3.4)
  { pattern: /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g, replace: '[IP]' },
  // Adresses IPv6 : cinq groupes au moins (une heure « 17:09:56 » n'en a que trois), ou forme abrégée « fe80::1 »
  { pattern: /\b(?:[\da-f]{1,4}:){4,7}[\da-f]{1,4}\b|\b(?:[\da-f]{1,4}:){1,6}:[\da-f]{1,4}\b/gi, replace: '[IP]' },
]

/** Texte sans secret ni adresse e-mail. */
export function redactText(text: string, rules: readonly RedactRule[] = SECRET_RULES): string {
  let result = text
  for (const rule of rules) result = result.replace(rule.pattern, rule.replace)
  return result
}
