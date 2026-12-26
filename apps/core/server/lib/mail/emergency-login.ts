import en from '../../../i18n/locales/en.json'
import fr from '../../../i18n/locales/fr.json'
import type { EmailLocale } from '../../../shared/utils/users'
import { escapeHtml, formatExpiry, interpolate } from './password-link'
import type { MailMessage } from './transport'

/**
 * E-mail aux administrateurs quand un compte de secours se connecte par mot de passe alors que la connexion passe par le
 * fournisseur d'identité (.claude/architecture-sso.md § 8), dans la langue de chacun. Module pur (testé), comme
 * mfa-notice.ts.
 */

type Messages = { app: string, mail: typeof fr.mail }
const MESSAGES: Record<EmailLocale, Messages> = {
  fr: { app: fr.app.name, mail: fr.mail },
  en: { app: en.app.name, mail: en.mail },
}

export interface EmergencyLoginMailInput {
  locale: EmailLocale
  to: string
  /** Adresse du compte de secours. */
  account: string
  date: Date
  /** Origine de l'installation (https://media.example.com). */
  site: string
}

export function emergencyLoginMail({ locale, to, account, date, site }: EmergencyLoginMailInput): MailMessage {
  const texts = MESSAGES[locale].mail
  const kind = texts.emergencyLogin
  const values = { app: MESSAGES[locale].app, account, site, date: formatExpiry(date, locale) }
  const t = (template: string) => interpolate(template, values)
  const h = (template: string) => escapeHtml(t(template))
  const subject = t(kind.subject)
  const text = [t(texts.greeting), '', t(kind.intro), '', t(kind.next), '', t(texts.signature)].join('\n')
  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#f4f5f7;color:#1f2937;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(subject)}" lang="${locale}" style="max-width:560px;margin:0 auto;padding:32px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${h(kind.heading)}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${h(texts.greeting)}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;">${h(kind.intro)}</p>
<p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#4b5563;">${h(kind.next)}</p>
<p style="margin:0;font-size:13px;color:#6b7280;">${h(texts.signature)}</p>
</div>
</body>
</html>
`
  return { to, subject, text, html }
}
