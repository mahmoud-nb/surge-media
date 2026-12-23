import type { Attributes, AttributeValue, Span } from './tracer'

/**
 * Corps d'un envoi OTLP/HTTP au format JSON (`POST …/v1/traces`), fonctions pures, testées. Règles de l'encodage JSON
 * d'OTLP : identifiants en hexadécimal, entiers de 64 bits en texte, énumérations en nombre.
 * https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding
 */

const STATUS_ERROR = 2
/** SQL, liste de codes : au-delà, une valeur est coupée. */
const MAX_VALUE = 2048

function attributeValue(value: AttributeValue) {
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number') return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value }
  return { stringValue: value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value }
}

function keyValues(attributes: Attributes) {
  const list: { key: string, value: ReturnType<typeof attributeValue> }[] = []
  for (const key in attributes) {
    const value = attributes[key]
    // NaN et l'infini n'existent pas en JSON.
    if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) continue
    list.push({ key, value: attributeValue(value) })
  }
  return list
}

/** Millisecondes (décimales comprises) depuis 1970 → nanosecondes en texte, sans perte due aux nombres flottants. */
export function unixNano(ms: number): string {
  const whole = Math.floor(ms)
  return String(BigInt(whole) * 1_000_000n + BigInt(Math.round((ms - whole) * 1e6)))
}

function spanPayload(span: Span) {
  const { offset, traceId } = span.trace
  return {
    traceId,
    spanId: span.spanId,
    ...(span.parent && { parentSpanId: span.parent.spanId }),
    name: span.name,
    kind: span.kind,
    startTimeUnixNano: unixNano(offset + span.start),
    endTimeUnixNano: unixNano(offset + span.end),
    attributes: keyValues(span.attributes),
    status: span.failed ? { code: STATUS_ERROR } : {},
  }
}

export function tracePayload(spans: readonly Span[], resource: Attributes, version?: string): string {
  return JSON.stringify({
    resourceSpans: [{
      resource: { attributes: keyValues(resource) },
      scopeSpans: [{ scope: { name: 'surge-media', ...(version && { version }) }, spans: spans.map(spanPayload) }],
    }],
  })
}

/** Opérations refusées par le collecteur dans une réponse 200 (`partialSuccess`). */
export function rejectedSpans(body: string): number {
  try {
    const { partialSuccess } = JSON.parse(body) as { partialSuccess?: { rejectedSpans?: string | number } }
    const count = Number(partialSuccess?.rejectedSpans ?? 0)
    return Number.isFinite(count) && count > 0 ? count : 0
  }
  catch {
    return 0
  }
}
