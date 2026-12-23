import { ADDRESS_RULES, MASK, type RedactRule, SECRET_RULES } from '#shared/redact'

/**
 * Masquage pour `surge-media diagnose` (.claude/architecture-diagnose.md, DG1, DG4, DG7) : URL de connexion
 * (identifiants, paramètres sensibles), anonymisation des hôtes, caviardage d'un journal exporté. Fonctions
 * pures, testées (tests/diagnose.test.ts). Le caviardage est un filet de sécurité : le rapport demande
 * toujours de relire avant d'envoyer.
 */

export { MASK }
const SENSITIVE_PARAM = /pass|secret|token|key|sig|auth|credential/i

/**
 * URL affichable : mot de passe et paramètres sensibles masqués (`?sslpassword=…`, `?token=…`), et le nom
 * d'utilisateur d'une adresse web, où les services de supervision placent leur jeton. Une valeur qui
 * n'est pas une URL (`file:./data/surge-media.db`, liste d'adresses) est rendue telle quelle.
 */
export function maskConnectionUrl(value: string): string {
  if (value.startsWith('file:')) return value
  let parsed: URL
  try {
    parsed = new URL(value)
  }
  catch {
    return value
  }
  if (!parsed.host) return value
  const sensitive = [...parsed.searchParams.keys()].filter(name => SENSITIVE_PARAM.test(name))
  // Rien à masquer : la valeur reste telle qu'écrite (URL.toString() ajouterait par exemple une barre finale).
  const webUser = parsed.username !== '' && /^https?:$/.test(parsed.protocol)
  if (!parsed.password && !webUser && !sensitive.length) return value
  if (webUser) parsed.username = MASK
  if (parsed.password) parsed.password = MASK
  for (const name of sensitive) parsed.searchParams.set(name, MASK)
  return parsed.toString()
}

/**
 * Valeur d'hôte anonymisée (`--anonymize`) : seul le schéma d'une URL reste (`https://…`), le chemin d'une
 * base SQLite aussi (il ne désigne pas de machine) ; toute autre valeur devient « … ».
 */
export function anonymizeHost(value: string): string {
  if (value.startsWith('file:')) return value
  const scheme = /^([a-z][a-z0-9+.-]*:)\/\//i.exec(value)
  return scheme ? `${scheme[1]}//…` : '…'
}

// ─── Journal exporté ────────────────────────────────────────────────────────────

/** Valeurs connues à retirer d'un journal : secrets et données personnelles lus dans la configuration. */
export interface KnownValue {
  name: string
  value: string
}

/** En deçà, une valeur est trop commune pour être cherchée telle quelle (« true », « 587 »…). */
export const KNOWN_VALUE_MIN_LENGTH = 6

/** Rapport envoyé hors de l'installation : les adresses IP partent aussi (le journal du serveur, lui, les garde). */
const RULES: readonly RedactRule[] = [...SECRET_RULES, ...ADDRESS_RULES]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Ligne JSON (NUXT_LOG_FORMAT=json), précédée ou non du nom du conteneur (`surge-media  | {…}`). */
const JSON_LINE = /^([^{]*)(\{.*\})\s*$/

/** Textes d'une valeur JSON transformés un par un ; clés, nombres et booléens inchangés. */
function mapStrings(value: unknown, transform: (text: string) => string): unknown {
  if (typeof value === 'string') return transform(value)
  if (Array.isArray(value)) return value.map(item => mapStrings(item, transform))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, transform)]))
}

/**
 * Caviarde des lignes de journal : valeurs connues d'abord (`[NUXT_APP_SECRET]`), puis les motifs ci-dessus.
 * Une ligne JSON est lue, caviardée texte par texte, puis réécrite : elle reste lisible par une machine, et une
 * valeur connue qui contient un guillemet ou un antislash (échappé dans le JSON) est trouvée quand même.
 * Rend les lignes et le nombre de remplacements.
 */
export function redactLines(lines: readonly string[], known: readonly KnownValue[]): { lines: string[], redactions: number } {
  const values = known
    .filter(item => item.value.length >= KNOWN_VALUE_MIN_LENGTH)
    // Les plus longues d'abord : une valeur contenue dans une autre ne laisse pas de reste.
    .sort((a, b) => b.value.length - a.value.length)
    .map(item => ({ pattern: new RegExp(escapeRegExp(item.value), 'g'), replace: `[${item.name}]` }))
  let redactions = 0
  const clean = (source: string): string => {
    let text = source
    for (const rule of [...values, ...RULES]) {
      text = text.replace(rule.pattern, (...args: string[]) => {
        redactions++
        const groups = args.slice(1, -2)
        return rule.replace.replace(/\$(\d)/g, (_, index: string) => groups[Number(index) - 1] ?? '')
      })
    }
    return text
  }
  const result = lines.map((line) => {
    const [, prefix = '', json] = JSON_LINE.exec(line) ?? []
    if (!json) return clean(line)
    let entry: unknown
    try {
      entry = JSON.parse(json)
    }
    catch {
      return clean(line)
    }
    const before = redactions
    const text = clean(prefix) + JSON.stringify(mapStrings(entry, clean))
    // Rien à retirer : la ligne reste telle qu'écrite.
    return redactions === before ? line : text
  })
  return { lines: result, redactions }
}
