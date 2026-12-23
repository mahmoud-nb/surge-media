import { switchValue } from '#shared/utils/switch'
import type { LogFunction } from '../log'
import type { Attributes } from './tracer'

/**
 * Réglages des traces (§ 4.6), lus une fois au démarrage : `NUXT_TRACING_*` (runtimeConfig.tracing) et variables
 * normalisées d'OpenTelemetry (`OTEL_*`, lues dans l'environnement). Une variable `OTEL_*` posée sur tout un cluster
 * n'active rien : il faut `NUXT_TRACING_ENABLED=on`. Fonctions pures, testées.
 * https://opentelemetry.io/docs/specs/otel/protocol/exporter/
 */

export interface TracingSettings {
  /** Adresse complète d'envoi, sans identifiants (déplacés dans `headers`). */
  url: string
  /** En-têtes d'envoi : jeton du service, jamais affichés ni journalisés. */
  headers: Record<string, string>
  timeoutMs: number
  gzip: boolean
  resource: Attributes
  /** Proportion gardée, hors diffusion. */
  ratio: number
  deliveryRatio: number
  slowMs: number
  trustParent: boolean
}

export type TracingDisabledReason = 'setting' | 'endpoint_missing' | 'endpoint_invalid' | 'sdk_disabled'
export type TracingResolution = { settings: TracingSettings, disabledBy: null } | { settings: null, disabledBy: TracingDisabledReason }

export const DEFAULT_RATIO = 0.1
export const DEFAULT_DELIVERY_RATIO = 0.01
export const DEFAULT_SLOW_MS = 1000
const DEFAULT_TIMEOUT_MS = 10_000
const MAX_DURATION_MS = 600_000

type Environment = Record<string, string | undefined>

/** `clé=valeur,clé2=valeur2`, valeurs encodées comme dans une URL (en-têtes et attributs de ressource d'OpenTelemetry). */
export function parsePairs(text: string | undefined): Record<string, string> {
  const pairs: Record<string, string> = {}
  for (const part of (text ?? '').split(',')) {
    const separator = part.indexOf('=')
    const key = part.slice(0, Math.max(separator, 0)).trim()
    if (!key) continue
    const value = part.slice(separator + 1).trim()
    try {
      pairs[key] = decodeURIComponent(value)
    }
    catch {
      pairs[key] = value
    }
  }
  return pairs
}

/** Adresse d'envoi : celle des traces telle quelle, sinon l'adresse commune suivie de `/v1/traces`. */
export function tracesUrl(env: Environment): URL | null | 'invalid' {
  const own = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim()
  const common = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
  if (!own && !common) return null
  const url = URL.parse(own || `${common!.replace(/\/+$/, '')}/v1/traces`)
  return url && (url.protocol === 'http:' || url.protocol === 'https:') ? url : 'invalid'
}

/** Adresse affichable : sans identifiants ni paramètres. */
export function displayedUrl(url: string): string {
  const parsed = URL.parse(url)
  return parsed ? `${parsed.origin}${parsed.pathname}` : ''
}

export interface TracingIdentity {
  version: string
  role: string
  host: string
  instance: string
}

export function resolveTracingSettings(
  config: { enabled?: unknown, deliveryRatio?: unknown, slowMs?: unknown, trustParent?: unknown } | undefined,
  env: Environment,
  identity: TracingIdentity,
  warn: LogFunction = () => {},
): TracingResolution {
  if (!switchValue(config?.enabled, false)) return { settings: null, disabledBy: 'setting' }
  if (env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true') return { settings: null, disabledBy: 'sdk_disabled' }
  const url = tracesUrl(env)
  if (!url) {
    warn('tracing.endpoint.missing')
    return { settings: null, disabledBy: 'endpoint_missing' }
  }
  if (url === 'invalid') {
    warn('tracing.endpoint.invalid')
    return { settings: null, disabledBy: 'endpoint_invalid' }
  }

  const number = (value: unknown, name: string, fallback: number, max: number): number => {
    const text = String(value ?? '').trim()
    if (!text) return fallback
    const parsed = Number(text)
    if (parsed >= 0 && parsed <= max) return parsed
    warn('config.number.invalid', { name, value: text, min: 0, max, fallback })
    return fallback
  }

  const protocol = (env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL || env.OTEL_EXPORTER_OTLP_PROTOCOL || 'http/json').trim().toLowerCase()
  if (protocol !== 'http/json') warn('tracing.protocol.unsupported', { protocol })

  const headers = Object.fromEntries(Object.entries({ ...parsePairs(env.OTEL_EXPORTER_OTLP_HEADERS), ...parsePairs(env.OTEL_EXPORTER_OTLP_TRACES_HEADERS) })
    .map(([name, value]) => [name.toLowerCase(), value]))
  // `fetch` refuse une adresse qui contient des identifiants.
  if (url.username || url.password) {
    headers.authorization ??= `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}`
    url.username = ''
    url.password = ''
  }

  const sampler = env.OTEL_TRACES_SAMPLER?.trim().toLowerCase().replace(/^parentbased_/, '')
  const ratio = sampler === 'always_on' ? 1 : sampler === 'always_off' ? 0 : number(env.OTEL_TRACES_SAMPLER_ARG, 'OTEL_TRACES_SAMPLER_ARG', DEFAULT_RATIO, 1)

  return {
    disabledBy: null,
    settings: {
      url: url.href,
      headers,
      timeoutMs: number(env.OTEL_EXPORTER_OTLP_TRACES_TIMEOUT || env.OTEL_EXPORTER_OTLP_TIMEOUT, 'OTEL_EXPORTER_OTLP_TIMEOUT', DEFAULT_TIMEOUT_MS, MAX_DURATION_MS) || DEFAULT_TIMEOUT_MS,
      gzip: (env.OTEL_EXPORTER_OTLP_TRACES_COMPRESSION || env.OTEL_EXPORTER_OTLP_COMPRESSION || 'gzip').trim().toLowerCase() !== 'none',
      resource: {
        'service.name': 'surge-media',
        'service.version': identity.version,
        'service.instance.id': identity.instance,
        'host.name': identity.host,
        'surgemedia.role': identity.role,
        'telemetry.sdk.name': 'surge-media',
        'telemetry.sdk.language': 'nodejs',
        'telemetry.sdk.version': identity.version,
        ...parsePairs(env.OTEL_RESOURCE_ATTRIBUTES),
        ...(env.OTEL_SERVICE_NAME?.trim() && { 'service.name': env.OTEL_SERVICE_NAME.trim() }),
      },
      ratio,
      deliveryRatio: number(config?.deliveryRatio, 'NUXT_TRACING_DELIVERY_RATIO', DEFAULT_DELIVERY_RATIO, 1),
      slowMs: number(config?.slowMs, 'NUXT_TRACING_SLOW_MS', DEFAULT_SLOW_MS, MAX_DURATION_MS),
      trustParent: switchValue(config?.trustParent, false),
    },
  }
}
