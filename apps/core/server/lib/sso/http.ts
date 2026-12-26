import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { CustomFetchOptions } from 'openid-client'
import { normalizeIp } from '../http/client-ip'

/**
 * Appels au fournisseur d'identité (.claude/architecture-sso.md § 5.2, SO22). Un fournisseur en réseau privé est permis,
 * contrairement aux webhooks : c'est le cas normal d'un Keycloak d'entreprise. Restent refusées les adresses qui ne
 * peuvent pas en être un : liens locaux (service de métadonnées des clouds), non spécifiées, multidiffusion. Contrôle
 * après la résolution du nom, sur l'adresse réellement jointe. Aucune redirection suivie, réponse de 1 Mio au plus.
 */

/** Délai par appel (secondes). */
export const SSO_TIMEOUT_SECONDS = 5
const MAX_RESPONSE_BYTES = 1024 * 1024

const denied = new BlockList()
denied.addSubnet('0.0.0.0', 8, 'ipv4')
denied.addSubnet('169.254.0.0', 16, 'ipv4')
denied.addAddress('100.100.100.200', 'ipv4') // métadonnées d'Alibaba Cloud
denied.addSubnet('224.0.0.0', 3, 'ipv4') // multidiffusion, réservées, diffusion
denied.addAddress('::', 'ipv6')
denied.addSubnet('fe80::', 10, 'ipv6')
denied.addAddress('fd00:ec2::254', 'ipv6') // métadonnées d'AWS
denied.addSubnet('ff00::', 8, 'ipv6')

const loopback = new BlockList()
loopback.addSubnet('127.0.0.0', 8, 'ipv4')
loopback.addAddress('::1', 'ipv6')

/** Adresse IP permise ? En `http://` (`insecure`), seulement la boucle locale. */
export function ssoAddressAllowed(address: string, insecure: boolean): boolean {
  const ip = normalizeIp(address)
  if (!ip) return false
  const family = isIP(ip) === 6 ? 'ipv6' : 'ipv4'
  return insecure ? loopback.check(ip, family) : !denied.check(ip, family)
}

export class SsoAddressError extends Error {
  readonly code = 'ESURGEFORBIDDEN'
  constructor() {
    super('Forbidden address')
    this.name = 'SsoAddressError'
  }
}

type Resolver = (hostname: string, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void
const systemResolver: Resolver = (hostname, callback) => dnsLookup(hostname, { all: true, verbatim: true }, callback)

function guardedLookup(insecure: boolean, resolve: Resolver) {
  return (hostname: string, options: { all?: boolean, family?: number | string }, callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void): void => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(error, [])
      const family = Number(String(options.family ?? 0).replace('IPv', ''))
      const wanted = family ? addresses.filter(item => item.family === family) : addresses
      if (!wanted.length) return callback(Object.assign(new Error('No address'), { code: 'ENOTFOUND' }), [])
      if (wanted.some(item => !ssoAddressAllowed(item.address, insecure))) return callback(new SsoAddressError(), [])
      if (options.all) callback(null, wanted)
      else callback(null, wanted[0]!.address, wanted[0]!.family)
    })
  }
}

/** Fonction `fetch` donnée à openid-client ; `resolve` : résolution des noms (tests). */
export function createSsoFetch(resolve: Resolver = systemResolver) {
  return (target: string, options: CustomFetchOptions): Promise<Response> => new Promise((fulfil, reject) => {
    const url = new URL(target)
    const insecure = url.protocol === 'http:'
    const host = url.hostname.replace(/^\[|\]$/g, '')
    // Adresse IP écrite dans l'URL : Node ne passe pas par `lookup`.
    if (isIP(host) && !ssoAddressAllowed(host, insecure)) return reject(new SsoAddressError())

    const body = options.body === undefined || options.body === null ? null : Buffer.from(String(options.body))
    const request = (insecure ? httpRequest : httpsRequest)(url, {
      method: options.method,
      headers: { ...options.headers, ...(body ? { 'content-length': String(body.length) } : {}) },
      signal: options.signal,
      lookup: guardedLookup(insecure, resolve) as never,
    })
    // Délai dépassé : la raison du signal (TimeoutError), que la bibliothèque sait classer.
    request.on('error', error => reject(options.signal?.aborted ? options.signal.reason : error))
    request.on('response', (response) => {
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_RESPONSE_BYTES) request.destroy(new Error('Response too large'))
        else chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => {
        const status = response.statusCode ?? 502
        const headers = new Headers()
        for (const [name, value] of Object.entries(response.headers)) for (const item of [value ?? []].flat()) headers.append(name, item)
        fulfil(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers }))
      })
    })
    request.end(body ?? undefined)
  })
}
