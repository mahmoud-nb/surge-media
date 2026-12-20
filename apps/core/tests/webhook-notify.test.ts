import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Suites d'une désactivation automatique de webhook (server/lib/webhooks/notify.ts) : entrée du journal d'audit,
 * e-mail aux propriétaires actifs et au créateur dans leur langue, et jamais d'erreur levée.
 */

const mocks = vi.hoisted(() => ({
  mailEnabled: true,
  sent: [] as { to: string, subject: string, text: string }[],
  failFor: null as string | null,
}))
vi.mock('../server/lib/mail/transport', () => ({
  mailEnabled: () => mocks.mailEnabled,
  sendMail: vi.fn(async (_event: unknown, message: { to: string, subject: string, text: string }) => {
    if (message.to === mocks.failFor) throw new Error('SMTP indisponible')
    mocks.sent.push(message)
  }),
}))

const { onWebhookDisabled } = await import('../server/lib/webhooks/notify')

const AT = new Date('2026-12-20T10:00:00Z')

describe('suites d\'une désactivation automatique', () => {
  let audits: unknown[]
  let userQuery: unknown
  let endpoint: Record<string, unknown> | null

  beforeEach(() => {
    audits = []
    userQuery = null
    mocks.sent = []
    mocks.mailEnabled = true
    mocks.failFor = null
    endpoint = { id: 'w1', url: 'https://hooks.example.com/a', projectId: 'p1', createdById: 'u2', project: { name: 'Site' } }
    vi.stubGlobal('usePrisma', async () => ({
      webhookEndpoint: { findUnique: async () => endpoint },
      user: {
        findMany: async (query: unknown) => {
          userQuery = query
          return [{ email: 'owner@example.com', locale: 'fr' }, { email: 'dev@example.com', locale: 'en' }, { email: 'autre@example.com', locale: 'de' }]
        },
      },
    }))
    vi.stubGlobal('recordSystemAudit', async (entry: unknown) => {
      audits.push(entry)
    })
    vi.stubGlobal('useRuntimeConfig', () => ({ siteUrl: 'https://media.example.com/' }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('journalise, puis écrit aux propriétaires actifs et au créateur, chacun dans sa langue', async () => {
    await onWebhookDisabled('w1', 'gone', AT)
    expect(audits).toEqual([{ action: 'webhook.disabled', projectId: 'p1', targetType: 'webhook', targetId: 'w1', data: { label: 'https://hooks.example.com/a', reason: 'gone' } }])
    expect(userQuery).toMatchObject({
      where: { isActive: true, OR: [{ projectMemberships: { some: { projectId: 'p1', role: 'OWNER' } } }, { id: 'u2' }] },
    })
    expect(mocks.sent.map(mail => [mail.to, mail.subject])).toEqual([
      ['owner@example.com', 'Webhook désactivé sur SurgeMedia'],
      ['dev@example.com', 'Webhook disabled on SurgeMedia'],
      // Langue inconnue : français.
      ['autre@example.com', 'Webhook désactivé sur SurgeMedia'],
    ])
    expect(mocks.sent[0]!.text).toContain('https://media.example.com/admin/projects/p1/webhooks/w1')
  })

  it('sans SMTP : journal seulement', async () => {
    mocks.mailEnabled = false
    await onWebhookDisabled('w1', 'failing', AT)
    expect(audits).toHaveLength(1)
    expect(mocks.sent).toEqual([])
  })

  it('créateur supprimé : propriétaires seulement', async () => {
    endpoint!.createdById = null
    await onWebhookDisabled('w1', 'backlog', AT)
    expect(userQuery).toMatchObject({ where: { OR: [{ projectMemberships: { some: { projectId: 'p1', role: 'OWNER' } } }] } })
  })

  it('un envoi en échec n\'empêche pas les suivants ; une base en panne ne lève rien', async () => {
    mocks.failFor = 'owner@example.com'
    await onWebhookDisabled('w1', 'gone', AT)
    expect(mocks.sent.map(mail => mail.to)).toEqual(['dev@example.com', 'autre@example.com'])

    vi.stubGlobal('usePrisma', async () => {
      throw new Error('base indisponible')
    })
    await expect(onWebhookDisabled('w1', 'gone', AT)).resolves.toBeUndefined()
  })

  it('destination déjà supprimée : rien', async () => {
    endpoint = null
    await onWebhookDisabled('w1', 'gone', AT)
    expect(audits).toEqual([])
    expect(mocks.sent).toEqual([])
  })
})
