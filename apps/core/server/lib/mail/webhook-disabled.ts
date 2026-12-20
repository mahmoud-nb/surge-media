import type { WebhookDisabledReason } from '#shared/utils/webhooks'
import en from '../../../i18n/locales/en.json'
import fr from '../../../i18n/locales/fr.json'
import type { EmailLocale } from '../../../shared/utils/users'
import { escapeHtml, formatExpiry, interpolate } from './password-link'
import type { MailMessage } from './transport'

/**
 * E-mail aux propriétaires d'un projet et au créateur d'un webhook quand le serveur le désactive (.claude/
 * architecture-webhooks.md § 7.4) : échecs répétés, destination disparue (410) ou trop de livraisons en attente. Dans la
 * langue du compte. Module pur (testé), comme password-link.ts.
 */

type Messages = { app: string, mail: typeof fr.mail }
const MESSAGES: Record<EmailLocale, Messages> = {
  fr: { app: fr.app.name, mail: fr.mail },
  en: { app: en.app.name, mail: en.mail },
}

export interface WebhookDisabledInput {
  locale: EmailLocale
  to: string
  reason: WebhookDisabledReason
  /** URL de la destination désactivée. */
  url: string
  project: string
  date: Date
  /** Origine de l'installation (https://media.example.com) ; vide si inconnue. */
  site: string
  /** Lien vers la fiche du webhook dans l'administration ; absent si l'origine est inconnue. */
  link?: string
}

export function webhookDisabledMail(input: WebhookDisabledInput): MailMessage {
  const texts = MESSAGES[input.locale].mail
  const kind = texts.webhookDisabled
  const values = {
    app: MESSAGES[input.locale].app,
    url: input.url,
    project: input.project,
    site: input.site,
    date: formatExpiry(input.date, input.locale),
  }
  const t = (template: string) => interpolate(template, values)
  const subject = t(kind.subject)
  const reason = t(kind.reasons[input.reason])
  const text = [
    t(texts.greeting),
    '',
    t(kind.intro),
    '',
    reason,
    '',
    t(kind.next),
    ...(input.link ? ['', t(kind.textAction), input.link] : []),
    '',
    t(texts.signature),
  ].join('\n')

  const h = (template: string) => escapeHtml(t(template))
  const link = input.link ? escapeHtml(input.link) : ''
  const action = input.link
    ? `<p style="margin:0 0 24px;"><a href="${link}" style="display:inline-block;padding:12px 20px;background-color:#1d4ed8;color:#ffffff;font-weight:600;text-decoration:none;border-radius:8px;">${h(kind.action)}</a></p>
<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#4b5563;">${h(texts.fallback)}</p>
<p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;"><a href="${link}" style="color:#1d4ed8;">${link}</a></p>
`
    : ''
  const html = `<!doctype html>
<html lang="${input.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#f4f5f7;color:#1f2937;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(subject)}" lang="${input.locale}" style="max-width:560px;margin:0 auto;padding:32px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${h(kind.heading)}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${h(texts.greeting)}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;word-break:break-word;">${h(kind.intro)}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escapeHtml(reason)}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;">${h(kind.next)}</p>
${action}<p style="margin:0;font-size:13px;color:#6b7280;">${h(texts.signature)}</p>
</div>
</body>
</html>
`
  return { to: input.to, subject, text, html }
}
