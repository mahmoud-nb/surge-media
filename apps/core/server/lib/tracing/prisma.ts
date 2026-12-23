import { classifyError, currentSpan, runInSpan, type Attributes, type Span, SPAN_KIND, startSpan, endSpan } from './tracer'

/**
 * Requêtes à la base (§ 9.3) : Prisma 7 cherche un assistant de trace dans `globalThis.V7_PRISMA_INSTRUMENTATION`, celui
 * que pose `@prisma/instrumentation`. Le nôtre le remplace, sans paquet ni option de génération. Ce point d'accroche
 * n'est pas documenté et porte la version majeure de Prisma : tests/tracing-prisma.test.ts échoue s'il change.
 *
 * Noms d'opération de Prisma (`prisma:client:operation`), reconnus par les outils de supervision. SQL avec ses
 * paramètres (`?`, `$1`), jamais leurs valeurs ; erreur décrite par son code (`P2002`), son message contient les valeurs.
 */

interface PrismaSpanOptions {
  name: string
  kind?: number
  attributes?: Attributes
  /** Rendu par `getActiveContext` au moment de l'appel. */
  context?: Span
}

/** Opérations gardées ; les autres (`serialize`, `compile`, `start_transaction`…) durent quelques microsecondes. */
const TRACED = new Set(['operation', 'transaction', 'db_query'])

function runInChildSpan<T>(options: PrismaSpanOptions | string, callback: (span?: unknown, context?: unknown) => T): T {
  const { name, attributes = {}, context } = typeof options === 'string' ? { name: options } as PrismaSpanOptions : options
  const parent = currentSpan() ?? (context?.trace.kept === null ? context : undefined)
  if (!parent || !TRACED.has(name)) return callback()
  const span = startSpan(`prisma:client:${name}`, { ...attributes }, parent, name === 'db_query' ? SPAN_KIND.client : SPAN_KIND.internal)
  const failed = (error: unknown): never => {
    span.attributes['error.type'] = classifyError(error).type
    span.failed = true
    endSpan(span)
    throw error
  }
  try {
    const result = runInSpan(span, () => callback())
    if (result instanceof Promise) {
      return result.then((value: unknown) => {
        endSpan(span)
        return value
      }, failed) as T
    }
    endSpan(span)
    return result
  }
  catch (error) {
    return failed(error)
  }
}

const helper = {
  // Sans trace en cours, Prisma ne prépare rien.
  isEnabled: () => currentSpan() !== undefined,
  getTraceParent: () => '00-10-10-00',
  dispatchEngineSpans: () => {},
  getActiveContext: () => currentSpan(),
  runInChildSpan,
}

const HOOK = 'V7_PRISMA_INSTRUMENTATION'

export function installPrismaTracing(): void {
  (globalThis as Record<string, unknown>)[HOOK] = { helper }
}

export function removePrismaTracing(): void {
  Reflect.deleteProperty(globalThis, HOOK)
}
