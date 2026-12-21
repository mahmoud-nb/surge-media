import { createHash, timingSafeEqual } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { bearerMatches, createHistogram, escapeLabelValue, formatMetrics, formatValue, histogramSamples, observe, requestArea } from '../server/lib/metrics/format'

/** Format Prometheus de `GET /metrics` (architecture-analytics § 8, AN-2). */

const digest = (value: string) => createHash('sha256').update(value).digest()

describe('format texte Prometheus', () => {
  it('aide, type, étiquettes échappées, valeurs spéciales', () => {
    const text = formatMetrics([
      { name: 'surgemedia_build_info', type: 'gauge', help: 'Version\nof "SurgeMedia".', samples: [{ labels: { version: '0.4.0', note: 'a"b\\c\nd' }, value: 1 }] },
      { name: 'surgemedia_empty_total', type: 'counter', help: 'Nothing yet.', samples: [] },
    ])
    expect(text).toBe([
      '# HELP surgemedia_build_info Version\\nof "SurgeMedia".',
      '# TYPE surgemedia_build_info gauge',
      'surgemedia_build_info{version="0.4.0",note="a\\"b\\\\c\\nd"} 1',
      '# HELP surgemedia_empty_total Nothing yet.',
      '# TYPE surgemedia_empty_total counter',
      '',
    ].join('\n'))
    expect(escapeLabelValue('plain')).toBe('plain')
    expect([formatValue(Number.NaN), formatValue(Infinity), formatValue(-Infinity), formatValue(0.25)]).toEqual(['NaN', '+Inf', '-Inf', '0.25'])
  })

  it('histogramme : cases cumulées, +Inf, somme et nombre', () => {
    const histogram = createHistogram()
    for (const seconds of [0.004, 0.005, 0.2, 3, 30]) observe(histogram, seconds)
    const samples = histogramSamples(histogram, { area: 'api' })
    const bucket = (le: string) => samples.find(sample => sample.suffix === '_bucket' && sample.labels?.le === le)!.value
    expect(bucket('0.005')).toBe(2)
    expect(bucket('0.1')).toBe(2)
    expect(bucket('0.25')).toBe(3)
    expect(bucket('5')).toBe(4)
    expect(bucket('10')).toBe(4)
    expect(bucket('+Inf')).toBe(5)
    expect(samples.at(-2)).toEqual({ suffix: '_sum', labels: { area: 'api' }, value: 33.209 })
    expect(samples.at(-1)).toEqual({ suffix: '_count', labels: { area: 'api' }, value: 5 })
  })
})

describe('accès et zones', () => {
  it('jeton Bearer comparé en temps constant', () => {
    expect(bearerMatches('Bearer s3cret-token', 's3cret-token', digest, timingSafeEqual)).toBe(true)
    expect(bearerMatches('bearer   s3cret-token  ', 's3cret-token', digest, timingSafeEqual)).toBe(true)
    expect(bearerMatches('Bearer s3cret-tokem', 's3cret-token', digest, timingSafeEqual)).toBe(false)
    expect(bearerMatches('Bearer s3cret', 's3cret-token', digest, timingSafeEqual)).toBe(false)
    expect(bearerMatches('Basic czNjcmV0', 's3cret-token', digest, timingSafeEqual)).toBe(false)
    expect(bearerMatches(undefined, 's3cret-token', digest, timingSafeEqual)).toBe(false)
    expect(bearerMatches('Bearer ', '', digest, timingSafeEqual)).toBe(false)
  })

  it('zone d\'une requête', () => {
    expect(requestArea('/m/abc/v2/full/photo.webp')).toBe('delivery')
    expect(requestArea('/api/v1/projects/p1/media')).toBe('api')
    expect(requestArea('/api/v1')).toBe('api')
    expect(requestArea('/admin/stats')).toBe('admin')
    expect(requestArea('/api/admin/stats')).toBe('admin')
    expect(requestArea('/api/auth/login')).toBe('admin')
    expect(requestArea('/api/health')).toBe('other')
    expect(requestArea('/api/v1x')).toBe('other')
    expect(requestArea('/')).toBe('other')
  })
})
