import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { WEBHOOK_URL_MAX_LENGTH, type WebhookErrorCode } from '#shared/utils/webhooks'
import { normalizeIp, type TrustedProxies, trustedProxies } from '../http/client-ip'
import type { LogFunction } from '../log'

/**
 * Garde réseau des appels sortants (SSRF, .claude/architecture-webhooks.md § 8, WH18, WH19). Fonctions pures,
 * testées adresse par adresse (tests/webhooks.test.ts) :
 *   - adresses interdites par défaut : non spécifiées, boucle locale, réseaux privés, liens locaux (dont le service de
 *     métadonnées des clouds 169.254.169.254), CGNAT, multidiffusion, diffusion, plages réservées et de documentation ;
 *   - réseaux ouverts par l'exploitant (`NUXT_WEBHOOKS_ALLOWED_NETWORKS`, syntaxe de `NUXT_TRUST_PROXY` : `loopback`,
 *     `private`, adresses, plages CIDR ; vide = aucun) : permis malgré la liste, et seuls permis en `http://` ;
 *   - contrôle à chaque connexion par la fonction `lookup` passée à `node:http(s)` : le nom est résolu puis chaque
 *     adresse contrôlée avant l'ouverture, et la connexion utilise une adresse contrôlée (pas de rebinding DNS).
 */

const DENIED: readonly [string, number, 'ipv4' | 'ipv6'][] = [
  ['0.0.0.0', 8, 'ipv4'], // non spécifiée, « ce réseau »
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'], // CGNAT
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'], // liens locaux, métadonnées des clouds
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'], // affectations IETF
  ['192.0.2.0', 24, 'ipv4'], // documentation
  ['192.88.99.0', 24, 'ipv4'], // relais 6to4 (obsolète)
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'], // bancs de mesure
  ['198.51.100.0', 24, 'ipv4'], // documentation
  ['203.0.113.0', 24, 'ipv4'], // documentation
  ['224.0.0.0', 4, 'ipv4'], // multidiffusion
  ['240.0.0.0', 4, 'ipv4'], // réservée, diffusion 255.255.255.255
  ['::', 128, 'ipv6'], // non spécifiée
  ['::1', 128, 'ipv6'],
  // Pas de ::ffff:0:0/96 : BlockList y ferait correspondre toute adresse IPv4. Les IPv4 « mappées » sont converties
  // en IPv4 (normalizeIp) avant le contrôle, puis jugées par les plages IPv4 ci-dessus.
  ['64:ff9b::', 96, 'ipv6'], // NAT64 : atteindrait une adresse IPv4 quelconque
  ['64:ff9b:1::', 48, 'ipv6'],
  ['100::', 64, 'ipv6'], // rejet
  ['2001::', 23, 'ipv6'], // affectations IETF (Teredo compris)
  ['2001:db8::', 32, 'ipv6'], // documentation
  ['2002::', 16, 'ipv6'], // 6to4 : embarque une adresse IPv4
  ['fc00::', 7, 'ipv6'], // adresses locales uniques
  ['fe80::', 10, 'ipv6'], // liens locaux
  ['ff00::', 8, 'ipv6'], // multidiffusion
]

const deniedList = new BlockList()
for (const [network, prefix, type] of DENIED) deniedList.addSubnet(network, prefix, type)

/** Politique d'adresses : réseaux ouverts par l'exploitant (null = aucun). */
export interface AddressPolicy {
  allowed: TrustedProxies | null
}

/** Réseaux autorisés d'après `NUXT_WEBHOOKS_ALLOWED_NETWORKS` (vide ou absent : aucun). */
export function allowedNetworks(setting: unknown, warn: LogFunction = () => {}): TrustedProxies | null {
  const text = typeof setting === 'string' ? setting.trim() : setting
  if (text === undefined || text === null || text === '' || text === false) return null
  return trustedProxies(text, warn, 'NUXT_WEBHOOKS_ALLOWED_NETWORKS')
}

/**
 * Verdict sur une adresse IP (déjà résolue) : permise, ou interdite. En `http://` (`insecure`), seules les adresses
 * des réseaux ouverts par l'exploitant sont permises.
 */
export function addressAllowed(address: string, policy: AddressPolicy, insecure: boolean): boolean {
  const ip = normalizeIp(address)
  if (!ip) return false
  if (policy.allowed?.(ip)) return true
  if (insecure) return false
  return !deniedList.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}

/** Nom d'hôte d'une URL sans crochets (`[::1]` → `::1`). */
export function urlHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '')
}

export type WebhookUrlCheck = { ok: true, url: string } | { ok: false, code: WebhookErrorCode }

/**
 * Contrôle d'une URL de destination à l'enregistrement (§ 8, point 1) : `https://`, ou `http://` quand l'exploitant
 * a ouvert des réseaux internes (adresse contrôlée à l'envoi) ; ni identifiants, ni fragment ; 191 caractères au plus.
 * Une adresse IP écrite dans l'URL (y compris sous une forme détournée, ramenée à sa forme normale par le parseur)
 * est contrôlée tout de suite. Renvoie l'URL normalisée.
 */
export function checkWebhookUrl(raw: string, policy: AddressPolicy): WebhookUrlCheck {
  const text = raw.trim()
  if (!text || text.length > WEBHOOK_URL_MAX_LENGTH) return { ok: false, code: 'WEBHOOK_URL_INVALID' }
  let url: URL
  try {
    url = new URL(text)
  }
  catch {
    return { ok: false, code: 'WEBHOOK_URL_INVALID' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, code: 'WEBHOOK_URL_INVALID' }
  if (url.username || url.password || url.hash || !url.hostname) return { ok: false, code: 'WEBHOOK_URL_INVALID' }
  const insecure = url.protocol === 'http:'
  const host = urlHost(url)
  if (isIP(host)) {
    if (!addressAllowed(host, policy, false)) return { ok: false, code: 'WEBHOOK_URL_FORBIDDEN' }
    if (insecure && !addressAllowed(host, policy, true)) return { ok: false, code: 'WEBHOOK_URL_INSECURE' }
  }
  else if (insecure && !policy.allowed) {
    return { ok: false, code: 'WEBHOOK_URL_INSECURE' }
  }
  const href = url.href
  if (href.length > WEBHOOK_URL_MAX_LENGTH) return { ok: false, code: 'WEBHOOK_URL_INVALID' }
  return { ok: true, url: href }
}

/** Erreur levée par la garde : l'envoi la classe en `forbidden_address`. */
export class ForbiddenAddressError extends Error {
  readonly code = 'ESURGEFORBIDDEN'
  constructor() {
    super('Forbidden address')
    this.name = 'ForbiddenAddressError'
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void
type Resolver = (hostname: string, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void

const systemResolver: Resolver = (hostname, callback) => dnsLookup(hostname, { all: true, verbatim: true }, callback)

/**
 * Fonction `lookup` pour `node:http(s).request` : résout le nom, refuse si **une** des adresses est interdite (un nom
 * qui mêle adresses publiques et internes est suspect), sinon répond avec les adresses contrôlées. Gère les deux
 * formes d'appel de Node (`all: true` avec la sélection automatique de famille, ou une seule adresse).
 */
export function guardedLookup(policy: AddressPolicy, insecure: boolean, resolve: Resolver = systemResolver) {
  return (hostname: string, options: { all?: boolean, family?: number } | number, callback: LookupCallback): void => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(error, [])
      const wanted = typeof options === 'object' && options.family ? addresses.filter(item => item.family === options.family) : addresses
      if (wanted.length === 0) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: 'ENOTFOUND' }), [])
      if (wanted.some(item => !addressAllowed(item.address, policy, insecure))) return callback(new ForbiddenAddressError(), [])
      if (typeof options === 'object' && options.all) return callback(null, wanted)
      callback(null, wanted[0]!.address, wanted[0]!.family)
    })
  }
}
