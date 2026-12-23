import en from '../../../i18n/locales/en.json'
import fr from '../../../i18n/locales/fr.json'
import type { EmailLocale } from '../../../shared/utils/users'
import { escapeHtml, formatExpiry, interpolate } from './password-link'
import type { MailMessage } from './transport'

/**
 * E-mail au titulaire d'un jeton personnel ou aux propriétaires d'un projet quand un identifiant d'API arrive à échéance
 * (.claude/architecture-supervision.md § 5.1), dans la langue du compte : un seul message pour tous ses identifiants. Aucune
 * valeur ni préfixe de clé. Module pur (testé), comme password-link.ts.
 */

type Messages = { app: string, mail: typeof fr.mail }
const MESSAGES: Record<EmailLocale, Messages> = {
  fr: { app: fr.app.name, mail: fr.mail },
  en: { app: en.app.name, mail: en.mail },
}

export interface CredentialExpiringItem {
  type: 'secret' | 'personal'
  name: string
  /** Projet d'une clé ; null pour un jeton personnel. */
  project: { id: string, name: string } | null
  expiresAt: Date
}

export interface CredentialExpiringMailInput {
  locale: EmailLocale
  to: string
  /** Origine de l'installation, sans barre finale ; vide si inconnue : pas de lien. */
  site: string
  items: readonly CredentialExpiringItem[]
}

function oneLine(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

export function credentialExpiringMail({ locale, to, site, items }: CredentialExpiringMailInput): MailMessage {
  const texts = MESSAGES[locale].mail
  const kind = texts.credentialExpiring
  const t = (template: string, params: Record<string, string> = {}) => interpolate(template, { app: MESSAGES[locale].app, site: site || MESSAGES[locale].app, ...params })
  const lines = items.map(item => ({
    text: t(item.project ? kind.items.secret : kind.items.personal, {
      name: oneLine(item.name),
      project: oneLine(item.project?.name ?? ''),
      date: formatExpiry(item.expiresAt, locale),
    }),
    link: site ? item.project ? `${site}/admin/projects/${encodeURIComponent(item.project.id)}/keys` : `${site}/admin/tokens` : '',
  }))
  const intro = items.length === 1 ? kind.intro : kind.introMany
  const subject = t(items.length === 1 ? kind.subject : kind.subjectMany, { name: oneLine(items[0]?.name ?? ''), count: String(items.length) })
  const text = [
    t(texts.greeting),
    '',
    t(intro),
    '',
    ...lines.flatMap(({ text: line, link }) => [`- ${line}`, ...(link ? [`  ${link}`] : [])]),
    '',
    t(kind.next),
    '',
    t(texts.signature),
  ].join('\n')
  const h = (template: string) => escapeHtml(t(template))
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
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${h(intro)}</p>
<ul style="margin:0 0 16px;padding:0 0 0 20px;font-size:15px;line-height:1.6;word-break:break-word;">
${lines.map(({ text: line, link }) => `<li style="margin:0 0 8px;">${escapeHtml(line)}${link ? ` <a href="${escapeHtml(link)}" style="color:#1d4ed8;">${h(kind.open)}</a>` : ''}</li>`).join('\n')}
</ul>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;">${h(kind.next)}</p>
<p style="margin:0;font-size:13px;color:#6b7280;">${h(texts.signature)}</p>
</div>
</body>
</html>
`
  return { to, subject, text, html }
}
