import type { LogFunction } from '../log'
import { createExporter, type Exporter, type ExporterStatus } from './exporter'
import { installPrismaTracing, removePrismaTracing } from './prisma'
import { displayedUrl, type TracingDisabledReason, type TracingResolution } from './settings'
import { installTracer } from './tracer'

export { detached, SPAN_KIND, type Span, withSpan, withTrace } from './tracer'

/** Mise en service des traces de ce processus et leur état (Réglages › Supervision, `/metrics`). */

let resolution: TracingResolution = { settings: null, disabledBy: 'setting' }
let exporter: Exporter | null = null

export function startTracing(next: TracingResolution, version: string, warn: LogFunction): void {
  resolution = next
  if (!next.settings) return
  const { url, headers, resource, timeoutMs, gzip } = next.settings
  exporter = createExporter({ url, headers, resource, timeoutMs, gzip, version, warn })
  installTracer(exporter.enqueue)
  installPrismaTracing()
}

/** Dernier envoi, à l'arrêt du serveur ; plus rien n'est tracé ensuite. */
export async function stopTracing(timeoutMs: number): Promise<void> {
  installTracer(null)
  removePrismaTracing()
  await exporter?.stop(timeoutMs)
  exporter = null
}

export function tracingExport(): ExporterStatus | null {
  return exporter?.status() ?? null
}

export interface TracingStatus {
  enabled: boolean
  disabledBy: TracingDisabledReason | null
  /** Adresse d'envoi, sans identifiants ni paramètres. */
  endpoint: string | null
  serviceName: string | null
  ratio: number | null
  deliveryRatio: number | null
  slowMs: number | null
  trustParent: boolean
  export: ExporterStatus | null
}

export function tracingStatus(): TracingStatus {
  const { settings, disabledBy } = resolution
  return {
    enabled: settings !== null,
    disabledBy,
    endpoint: settings && displayedUrl(settings.url),
    serviceName: settings && String(settings.resource['service.name']),
    ratio: settings?.ratio ?? null,
    deliveryRatio: settings?.deliveryRatio ?? null,
    slowMs: settings?.slowMs ?? null,
    trustParent: settings?.trustParent ?? false,
    export: tracingExport(),
  }
}
