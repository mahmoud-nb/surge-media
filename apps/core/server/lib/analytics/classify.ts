import { REFERRER_SPECIAL } from '#shared/utils/analytics'
import { createLruCache } from '../cache/lru'

/**
 * Classement d'une requête de diffusion (architecture-analytics § 5.2 et § 5.3) : domaine du site qui affiche le
 * média et famille du client. Fonctions pures ; les variantes mises en cache servent le chemin chaud de `/m/`
 * (en-têtes identiques d'une requête à l'autre pour un même site ou navigateur). Rien n'est enregistré en dehors du
 * résultat : ni chemin de page, ni User-Agent complet (AN2).
 */

/**
 * Domaine de l'en-tête `Referer` : nom d'hôte en minuscules, sans port ni chemin ; adresse IP, administration de
 * l'instance (`siteHost`), application Android, absent ou illisible : valeurs spéciales.
 */
export function referrerHost(referer: string | undefined, siteHost: string | null): string {
  if (!referer) return REFERRER_SPECIAL.direct
  if (referer.startsWith('android-app://')) return REFERRER_SPECIAL.app
  let host: string
  try {
    const url = new URL(referer)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return REFERRER_SPECIAL.unknown
    host = url.hostname.toLowerCase()
  }
  catch {
    return REFERRER_SPECIAL.unknown
  }
  if (!host) return REFERRER_SPECIAL.unknown
  if (host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return REFERRER_SPECIAL.ip
  if (siteHost && host === siteHost) return REFERRER_SPECIAL.admin
  if (host.endsWith('.')) host = host.slice(0, -1)
  return host.slice(0, 191)
}

const MIME_FORMATS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/mp2t': 'ts',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'application/vnd.apple.mpegurl': 'm3u8',
  'application/x-mpegurl': 'm3u8',
  'text/vtt': 'vtt',
  'application/pdf': 'pdf',
}

/** Format servi (dimension `format`) d'après le type MIME : `image/avif` → `avif`, `image/jpeg` → `jpg`. */
export function formatOfMime(mimeType: string): string {
  const type = mimeType.split(';', 1)[0]!.trim().toLowerCase()
  const known = MIME_FORMATS[type]
  if (known) return known
  const subtype = type.slice(type.indexOf('/') + 1).replace(/^x-/, '')
  return /^[a-z0-9.+-]{1,16}$/.test(subtype) ? subtype : 'other'
}

/** Familles de clients ; `credential` = accès par l'en-tête Authorization (application). */
export type ClientFamily = 'browser' | 'robot' | 'tool' | 'credential'
export type RobotKind = 'google' | 'bing' | 'social' | 'seo' | 'other'

export interface ClientClass {
  family: ClientFamily
  robot: RobotKind | null
}

const ROBOTS: readonly (readonly [RobotKind, RegExp])[] = [
  ['google', /googlebot|google-inspectiontool|googleother|google-extended|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|storebot-google|google-read-aloud/i],
  ['bing', /bingbot|bingpreview|msnbot|adidxbot/i],
  ['social', /facebookexternalhit|facebookcatalog|meta-externalagent|twitterbot|linkedinbot|slackbot|slack-imgproxy|discordbot|telegrambot|whatsapp|pinterest(?:bot)?\/|redditbot|skypeuripreview|embedly|mastodon|bluesky|vkshare|snapchat/i],
  ['seo', /ahrefsbot|semrushbot|mj12bot|dotbot|rogerbot|screaming frog|seokicks|serpstatbot|dataforseobot|blexbot|barkrowler|petalbot/i],
  ['other', /bot\b|bot\/|crawler|spider|crawl|slurp|duckduckbot|baiduspider|yandex(?:bot|images)|applebot|amazonbot|bytespider|gptbot|chatgpt-user|oai-searchbot|claudebot|claude-web|anthropic-ai|perplexitybot|ccbot|archive\.org_bot|ia_archiver|headlesschrome|lighthouse|pagespeed|uptimerobot|pingdom|statuscake/i],
]

const TOOLS = /^(?:curl|wget|httpie|python-requests|python-urllib|python-httpx|aiohttp|go-http-client|java\/|okhttp|apache-httpclient|node-fetch|undici|axios|got|node\b|deno\/|bun\/|ruby|faraday|guzzlehttp|php|libwww-perl|postmanruntime|insomnia|powershell|winhttp|ffmpeg|lavf|libmpv|vlc|gstreamer)/i

export function clientFamily(userAgent: string | undefined, hasAuthorization: boolean): ClientClass {
  if (hasAuthorization) return { family: 'credential', robot: null }
  const agent = userAgent?.trim() ?? ''
  if (!agent) return { family: 'tool', robot: null }
  for (const [kind, pattern] of ROBOTS) {
    if (pattern.test(agent)) return { family: 'robot', robot: kind }
  }
  if (TOOLS.test(agent)) return { family: 'tool', robot: null }
  return { family: 'browser', robot: null }
}

const BROWSER: ClientClass = { family: 'browser', robot: null }
const CREDENTIAL: ClientClass = { family: 'credential', robot: null }

/** Variantes mises en cache (LRU) pour le chemin chaud de la diffusion. */
export function createRequestClassifier(siteHost: string | null) {
  const agents = createLruCache<ClientClass>({ max: 2000, ttlMs: 3_600_000 })
  const referrers = createLruCache<string>({ max: 2000, ttlMs: 3_600_000 })
  return {
    client(userAgent: string | undefined, hasAuthorization: boolean): ClientClass {
      if (hasAuthorization) return CREDENTIAL
      if (!userAgent) return clientFamily(userAgent, false)
      const known = agents.get(userAgent)
      if (known) return known
      const result = clientFamily(userAgent, false)
      // Un User-Agent de plus de 512 caractères n'est pas gardé (en-tête forgé) ; le résultat reste juste.
      if (userAgent.length <= 512) agents.set(userAgent, result.family === 'browser' ? BROWSER : result)
      return result
    },
    referrer(referer: string | undefined): string {
      if (!referer) return REFERRER_SPECIAL.direct
      const known = referrers.get(referer)
      if (known) return known
      const result = referrerHost(referer, siteHost)
      if (referer.length <= 512) referrers.set(referer, result)
      return result
    },
  }
}
