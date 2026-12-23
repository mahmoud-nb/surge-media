import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '../server/generated/prisma/sqlite/client'
import { tracePayload } from '../server/lib/tracing/otlp'
import { installPrismaTracing, removePrismaTracing } from '../server/lib/tracing/prisma'
import { installTracer, type Span, withTrace } from '../server/lib/tracing/tracer'

/**
 * Point d'accroche de Prisma, non documenté : si une mise à jour le change, ces tests échouent au lieu de laisser les
 * traces perdre les requêtes à la base en silence. Base SQLite en mémoire, sans table.
 */
describe('requêtes de Prisma dans les traces', () => {
  const spans: Span[] = []
  let client: PrismaClient
  beforeAll(async () => {
    installPrismaTracing()
    installTracer(batch => spans.push(...batch))
    client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: ':memory:' }), errorFormat: 'minimal' })
    await client.$executeRawUnsafe('CREATE TABLE essai (id INTEGER, nom TEXT)')
  })
  afterAll(async () => {
    await client.$disconnect()
    installTracer(null)
    removePrismaTracing()
  })
  beforeEach(() => {
    spans.length = 0
  })
  const names = () => spans.map(span => span.name)

  it('opération, SQL sans ses valeurs, rattachés à l\'étape en cours', async () => {
    await withTrace('t', {}, () => client.$queryRaw`SELECT nom FROM essai WHERE nom = ${'jane.doe'}`)
    expect(names()).toEqual(['prisma:client:db_query', 'prisma:client:operation', 't'])
    const [query, operation, root] = spans
    expect(query!.parent?.spanId).toBe(operation!.spanId)
    expect(operation!.parent?.spanId).toBe(root!.spanId)
    expect(query).toMatchObject({ kind: 3, failed: false, attributes: { 'db.system.name': 'sqlite' } })
    expect(query!.attributes['db.query.text']).toContain('WHERE nom = ?')
    expect(operation!.attributes.method).toBe('queryRaw')
    expect(tracePayload(spans, {})).not.toContain('jane')
  })

  it('erreur : modèle, action et code, jamais le message ni les valeurs', async () => {
    await withTrace('t', {}, () => client.user.findUnique({ where: { email: 'jane.doe@example.com' } }).catch(() => null))
    const operation = spans.find(span => span.name === 'prisma:client:operation')!
    expect(operation).toMatchObject({ failed: true, attributes: { 'model': 'User', 'method': 'findUnique', 'name': 'User.findUnique', 'error.type': 'P2021' } })
    expect(tracePayload(spans, {})).not.toMatch(/jane|does not exist/)
  })

  it('transaction : ses requêtes sont dessous', async () => {
    await withTrace('t', {}, () => client.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO essai VALUES (${1}, ${'a'})`
      await tx.$executeRaw`INSERT INTO essai VALUES (${2}, ${'b'})`
    }))
    const transaction = spans.find(span => span.name === 'prisma:client:transaction')!
    expect(spans.filter(span => span.name === 'prisma:client:operation' && span.parent?.spanId === transaction.spanId)).toHaveLength(2)
  })

  it('hors d\'une trace : rien', async () => {
    await client.$queryRaw`SELECT 1`
    expect(spans).toEqual([])
  })
})
