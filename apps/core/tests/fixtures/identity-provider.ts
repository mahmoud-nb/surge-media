import { createHash, createHmac, generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Faux fournisseur OpenID Connect pour les tests du SSO : découverte, clés, échange du code (PKCE, code à usage unique,
 * authentification du client) et `userinfo`, sur la boucle locale. `authorize` joue le navigateur chez le fournisseur et
 * rend l'adresse de retour. `defect` fausse la réponse, comme le ferait un attaquant ou un fournisseur mal réglé.
 */

export const CLIENT_ID = 'surge-media'
export const CLIENT_SECRET = 'fake-client-secret'

export type IdentityProviderDefect
  = | 'signature' | 'tampered' | 'alg-none' | 'hs256' | 'issuer' | 'audience' | 'nonce' | 'expired' | 'not-yet' | 'late-clock'
    | 'no-id-token' | 'userinfo-subject'

const base64url = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)

interface PendingCode { claims: Record<string, unknown>, challenge: string, redirectUri: string, nonce: string, defect?: IdentityProviderDefect, token: string }

export interface AuthorizeOptions {
  /** Revendications du jeton d'identité, en plus de `iss`, `aud`, `sub`… */
  claims?: Record<string, unknown>
  /** Revendications servies seulement par `userinfo`. */
  userInfo?: Record<string, unknown>
  defect?: IdentityProviderDefect
  /** Erreur renvoyée à la place du code. */
  error?: string
}

export class FakeIdentityProvider {
  private server: Server
  private keys = [this.newKey()]
  private stranger = this.newKey()
  private codes = new Map<string, PendingCode>()
  private userInfos = new Map<string, Record<string, unknown>>()
  issuer = ''
  /** Requêtes reçues, par chemin. */
  hits: Record<string, number> = {}
  /** Remplace le document de découverte. */
  discovery: Record<string, unknown> = {}

  constructor() {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', this.issuer)
      this.hits[url.pathname] = (this.hits[url.pathname] ?? 0) + 1
      const json = (status: number, body: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
      const chunks: Buffer[] = []
      request.on('data', chunk => chunks.push(chunk))
      request.on('end', () => {
        if (url.pathname === '/.well-known/openid-configuration') return json(200, this.metadata())
        if (url.pathname === '/jwks') return json(200, { keys: this.keys.map(({ publicKey, kid }) => ({ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' })) })
        if (url.pathname === '/token') return this.token(new URLSearchParams(Buffer.concat(chunks).toString()), json)
        if (url.pathname === '/userinfo') {
          const info = this.userInfos.get((request.headers.authorization ?? '').replace('Bearer ', ''))
          return info ? json(200, info) : json(401, {})
        }
        return json(404, {})
      })
    })
  }

  async listen(): Promise<this> {
    await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve))
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
    return this
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise(resolve => this.server.close(resolve))
  }

  private newKey(): { publicKey: KeyObject, privateKey: KeyObject, kid: string } {
    return { ...generateKeyPairSync('rsa', { modulusLength: 2048 }), kid: randomUUID() }
  }

  /** Remplace la clé de signature. */
  rotate(): void {
    this.keys = [this.newKey()]
  }

  private metadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/auth`,
      token_endpoint: `${this.issuer}/token`,
      userinfo_endpoint: `${this.issuer}/userinfo`,
      jwks_uri: `${this.issuer}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      authorization_response_iss_parameter_supported: true,
      ...this.discovery,
    }
  }

  /** L'utilisateur s'identifie : adresse de retour vers l'application. */
  authorize(authorizationUrl: string, { claims = {}, userInfo, defect, error }: AuthorizeOptions = {}): URL {
    const query = new URL(authorizationUrl).searchParams
    const back = new URL(query.get('redirect_uri')!)
    back.searchParams.set('state', query.get('state')!)
    back.searchParams.set('iss', this.issuer)
    if (error) {
      back.searchParams.set('error', error)
      return back
    }
    const code = randomUUID()
    const token = randomUUID()
    const subject = claims.sub ?? 'subject-1'
    if (userInfo) this.userInfos.set(token, { sub: defect === 'userinfo-subject' ? 'someone-else' : subject, ...userInfo })
    this.codes.set(code, { claims: { sub: subject, ...claims }, challenge: query.get('code_challenge')!, redirectUri: query.get('redirect_uri')!, nonce: query.get('nonce')!, defect, token })
    back.searchParams.set('code', code)
    return back
  }

  private token(body: URLSearchParams, json: (status: number, body: unknown) => unknown) {
    if (body.get('client_id') !== CLIENT_ID || body.get('client_secret') !== CLIENT_SECRET) return json(401, { error: 'invalid_client' })
    const pending = this.codes.get(body.get('code') ?? '')
    this.codes.delete(body.get('code') ?? '')
    const challenge = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
    if (!pending || pending.challenge !== challenge || pending.redirectUri !== body.get('redirect_uri')) return json(400, { error: 'invalid_grant' })
    const { defect, claims } = pending
    return json(200, {
      access_token: pending.token,
      token_type: 'Bearer',
      expires_in: 300,
      ...(defect === 'no-id-token' ? {} : { id_token: this.idToken(claims, pending.nonce, defect) }),
    })
  }

  private idToken(claims: Record<string, unknown>, nonce: string, defect?: IdentityProviderDefect): string {
    const key = defect === 'signature' ? this.stranger : this.keys[0]!
    const shift = defect === 'not-yet' ? 300 : defect === 'late-clock' ? 20 : defect === 'expired' ? -3600 : 0
    const payload = {
      iss: defect === 'issuer' ? 'https://evil.example' : this.issuer,
      aud: defect === 'audience' ? 'another-client' : CLIENT_ID,
      iat: now() + shift,
      nbf: now() + shift,
      exp: now() + shift + 300,
      nonce: defect === 'nonce' ? 'another-nonce' : nonce,
      ...claims,
    }
    const alg = defect === 'alg-none' ? 'none' : defect === 'hs256' ? 'HS256' : 'RS256'
    const head = `${base64url({ alg, kid: this.keys[0]!.kid, typ: 'JWT' })}.${base64url(payload)}`
    if (alg === 'none') return `${head}.`
    if (alg === 'HS256') return `${head}.${createHmac('sha256', CLIENT_SECRET).update(head).digest('base64url')}`
    const signature = sign('RSA-SHA256', Buffer.from(head), key.privateKey).toString('base64url')
    // Contenu changé après la signature.
    if (defect === 'tampered') return `${head.split('.')[0]}.${base64url({ ...payload, sub: 'admin' })}.${signature}`
    return `${head}.${signature}`
  }
}
