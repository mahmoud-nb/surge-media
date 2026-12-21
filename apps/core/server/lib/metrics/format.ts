/**
 * Format texte de Prometheus (exposition 0.0.4), écrit à la main sans dépendance (architecture-analytics § 8, AN-2).
 * Fonctions pures, testées (tests/metrics.test.ts).
 */

export type MetricType = 'counter' | 'gauge' | 'histogram' | 'summary'
export type Labels = Record<string, string>

export interface MetricSample {
  /** Suffixe du nom (`_bucket`, `_sum`, `_count` d'un histogramme), vide sinon. */
  suffix?: string
  labels?: Labels
  value: number
}

export interface MetricFamily {
  name: string
  help: string
  type: MetricType
  samples: MetricSample[]
}

/** Valeur d'étiquette : barre oblique inverse, guillemet et saut de ligne échappés. */
export function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
}

/** Texte d'aide : barre oblique inverse et saut de ligne échappés. */
function escapeHelp(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')
}

export function formatValue(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return '+Inf'
  if (value === -Infinity) return '-Inf'
  return String(value)
}

function formatLabels(labels: Labels | undefined): string {
  const entries = Object.entries(labels ?? {})
  if (entries.length === 0) return ''
  return `{${entries.map(([key, value]) => `${key}="${escapeLabelValue(value)}"`).join(',')}}`
}

/** Familles de métriques au format texte ; une famille sans échantillon garde son aide et son type. */
export function formatMetrics(families: readonly MetricFamily[]): string {
  const lines: string[] = []
  for (const family of families) {
    lines.push(`# HELP ${family.name} ${escapeHelp(family.help)}`, `# TYPE ${family.name} ${family.type}`)
    for (const sample of family.samples) lines.push(`${family.name}${sample.suffix ?? ''}${formatLabels(sample.labels)} ${formatValue(sample.value)}`)
  }
  return `${lines.join('\n')}\n`
}

/** Bornes des durées de réponse (secondes), comme celles des clients Prometheus officiels. */
export const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

export interface Histogram {
  /** Observations par borne (non cumulées), plus le dépassement en dernière case. */
  counts: number[]
  sum: number
  count: number
}

export function createHistogram(): Histogram {
  return { counts: Array.from({ length: DURATION_BUCKETS.length + 1 }, () => 0), sum: 0, count: 0 }
}

export function observe(histogram: Histogram, seconds: number): void {
  let index = DURATION_BUCKETS.findIndex(bound => seconds <= bound)
  if (index < 0) index = DURATION_BUCKETS.length
  histogram.counts[index]!++
  histogram.sum += seconds
  histogram.count++
}

/** Échantillons d'un histogramme : cases cumulées (`le`), `+Inf`, somme et nombre. */
export function histogramSamples(histogram: Histogram, labels: Labels = {}): MetricSample[] {
  const samples: MetricSample[] = []
  let cumulative = 0
  DURATION_BUCKETS.forEach((bound, index) => {
    cumulative += histogram.counts[index]!
    samples.push({ suffix: '_bucket', labels: { ...labels, le: String(bound) }, value: cumulative })
  })
  samples.push({ suffix: '_bucket', labels: { ...labels, le: '+Inf' }, value: histogram.count })
  samples.push({ suffix: '_sum', labels, value: Math.round(histogram.sum * 1e6) / 1e6 })
  samples.push({ suffix: '_count', labels, value: histogram.count })
  return samples
}

/** Comparaison en temps constant de l'en-tête `Authorization` avec le jeton attendu (empreintes de même taille). */
export function bearerMatches(header: string | undefined, token: string, digest: (value: string) => Buffer, equal: (a: Buffer, b: Buffer) => boolean): boolean {
  if (!token || !header) return false
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header)
  if (!match) return false
  return equal(digest(match[1]!), digest(token))
}

/**
 * Zone d'une requête : diffusion (`/m/`), API v1, administration (pages `/admin`, routes `/api/admin` et
 * `/api/auth`), autre (pages publiques, connexion, santé, fichiers de l'interface).
 */
export function requestArea(path: string): 'delivery' | 'api' | 'admin' | 'other' {
  if (path.startsWith('/m/')) return 'delivery'
  if (path === '/api/v1' || path.startsWith('/api/v1/')) return 'api'
  if (path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/admin/') || path.startsWith('/api/auth/')) return 'admin'
  return 'other'
}
