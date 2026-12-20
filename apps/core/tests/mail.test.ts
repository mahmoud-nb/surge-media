import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { formatExpiry, passwordLinkMail } from '../server/lib/mail/password-link'
import { webhookDisabledMail } from '../server/lib/mail/webhook-disabled'
import { emailPasswordLinkSchema } from '../shared/schemas/users'
import { EMAIL_LOCALES } from '../shared/utils/users'

const base = {
  to: 'invite@example.com',
  url: 'https://media.example.com/password/AbC_dEf-123',
  expiresAt: new Date('2026-10-11T08:30:00Z'),
  timeZone: 'Europe/Paris',
  sender: 'Alice Martin',
  site: 'https://media.example.com',
} as const

describe('e-mail d\'un lien de mot de passe', () => {
  it('invitation en français : objet, expéditeur, compte, lien, échéance avec fuseau', () => {
    const mail = passwordLinkMail({ ...base, locale: 'fr', purpose: 'INVITATION' })
    expect(mail.to).toBe('invite@example.com')
    expect(mail.subject).toBe('Votre invitation à SurgeMedia')
    expect(mail.text).toContain('Alice Martin vous invite à rejoindre l\'administration de SurgeMedia avec le compte invite@example.com.')
    expect(mail.text).toContain(`ouvrez ce lien :\n${base.url}\n`)
    expect(mail.text).toContain('11 octobre 2026')
    expect(mail.text).toContain('10:30')
    expect(mail.text).not.toMatch(/\{\w+\}/)
    expect(mail.html).toContain('<html lang="fr">')
    expect(mail.html).toContain(`href="${base.url}"`)
    expect(mail.html).not.toMatch(/\{\w+\}/)
  })

  it('réinitialisation en anglais', () => {
    const mail = passwordLinkMail({ ...base, locale: 'en', purpose: 'RESET' })
    expect(mail.subject).toBe('Reset your SurgeMedia password')
    expect(mail.text).toContain('Alice Martin requested a password reset for your SurgeMedia account (invite@example.com).')
    expect(mail.text).toContain('October 11, 2026')
    expect(mail.html).toContain('<html lang="en">')
  })

  it('échappe les valeurs dans la version HTML', () => {
    const mail = passwordLinkMail({ ...base, locale: 'fr', purpose: 'INVITATION', sender: '<script>alert(1)</script> & co' })
    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; co')
    expect(mail.text).toContain('<script>alert(1)</script> & co')
  })

  it('fuseau horaire invalide : celui du serveur, sans erreur', () => {
    expect(() => formatExpiry(base.expiresAt, 'fr', 'Pas/Un_Fuseau')).not.toThrow()
    expect(formatExpiry(base.expiresAt, 'en', 'UTC')).toContain('08:30')
  })

  it('langues des e-mails = langues de l\'interface (nuxt.config.ts)', () => {
    const config = readFileSync(new URL('../nuxt.config.ts', import.meta.url), 'utf8')
    const codes = [...config.matchAll(/\{ code: '(\w+)'/g)].map(match => match[1])
    expect([...EMAIL_LOCALES].sort()).toEqual(codes.sort())
  })

  it('demande d\'envoi : jeton d\'un lien, langue connue', () => {
    expect(emailPasswordLinkSchema.safeParse({ token: 'AbC_dEf-123', locale: 'fr', timeZone: 'Europe/Paris' }).success).toBe(true)
    expect(emailPasswordLinkSchema.safeParse({ token: '../x', locale: 'fr' }).success).toBe(false)
    expect(emailPasswordLinkSchema.safeParse({ token: 'abc', locale: 'de' }).success).toBe(false)
    expect(emailPasswordLinkSchema.safeParse({ token: '', locale: 'en' }).success).toBe(false)
  })
})

describe('e-mail d\'un webhook désactivé', () => {
  const input = {
    to: 'owner@example.com',
    url: 'https://hooks.example.com/surge?a=1&b=2',
    project: 'Site <vitrine>',
    date: new Date('2026-12-20T10:00:00Z'),
    site: 'https://media.example.com',
    link: 'https://media.example.com/admin/projects/p1/webhooks/w1',
  } as const

  it('en français : objet, projet, URL, raison, lien vers la fiche', () => {
    const mail = webhookDisabledMail({ ...input, locale: 'fr', reason: 'gone' })
    expect(mail.to).toBe('owner@example.com')
    expect(mail.subject).toBe('Webhook désactivé sur SurgeMedia')
    expect(mail.text).toContain('Le webhook https://hooks.example.com/surge?a=1&b=2 du projet « Site <vitrine> »')
    expect(mail.text).toContain('410 (Gone)')
    expect(mail.text).toContain(`${input.link}\n`)
    expect(mail.text).toContain('20 décembre 2026')
    expect(mail.text).not.toMatch(/\{\w+\}/)
    expect(mail.html).toContain('<html lang="fr">')
    expect(mail.html).toContain(`href="${input.link}"`)
    expect(mail.html).not.toMatch(/\{\w+\}/)
  })

  it('en anglais, chaque raison a son texte', () => {
    const texts = (['failing', 'gone', 'backlog'] as const).map(reason => webhookDisabledMail({ ...input, locale: 'en', reason }).text)
    expect(texts[0]).toContain('last 10 attempts failed')
    expect(texts[1]).toContain('410 (Gone)')
    expect(texts[2]).toContain('50,000')
    expect(new Set(texts).size).toBe(3)
    expect(webhookDisabledMail({ ...input, locale: 'en', reason: 'gone' }).subject).toBe('Webhook disabled on SurgeMedia')
  })

  it('échappe les valeurs dans la version HTML', () => {
    const mail = webhookDisabledMail({ ...input, locale: 'fr', reason: 'failing' })
    expect(mail.html).not.toContain('<vitrine>')
    expect(mail.html).toContain('Site &lt;vitrine&gt;')
    expect(mail.html).toContain('a=1&amp;b=2')
  })

  it('sans origine connue : pas de bouton ni de lien', () => {
    const mail = webhookDisabledMail({ ...input, site: '', link: undefined, locale: 'fr', reason: 'backlog' })
    expect(mail.html).not.toContain('<a ')
    expect(mail.text).not.toContain('/admin/projects/')
  })
})
