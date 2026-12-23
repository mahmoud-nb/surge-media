import { type OperationsAlertCode, opsAlertKey, opsAlertParams } from '#shared/utils/ops-alerts'
import en from '../../../i18n/locales/en.json'
import fr from '../../../i18n/locales/fr.json'
import type { EmailLocale } from '../../../shared/utils/users'
import type { Notice } from '../alerts/store'
import { escapeHtml, formatExpiry, interpolate } from './password-link'
import type { MailMessage } from './transport'

/**
 * E-mail des alertes d'exploitation (.claude/architecture-supervision.md § 5.3), dans la langue de l'abonnement : un seul
 * pour toutes les alertes ouvertes, rappelées ou résolues au même passage. Donne aussi le texte d'une alerte au webhook.
 * Module pur (testé), comme password-link.ts.
 */

type Messages = { app: string, mail: typeof fr.mail, alerts: typeof fr.opsAlerts }
const MESSAGES: Record<EmailLocale, Messages> = {
  fr: { app: fr.app.name, mail: fr.mail, alerts: fr.opsAlerts },
  en: { app: en.app.name, mail: en.mail, alerts: en.opsAlerts },
}

export type OpsAlertNotice = Notice & { code: OperationsAlertCode }

interface AlertText {
  title: string
  text: string
  advice: string
}

/** Texte `opsAlerts.<clé>` d'un fichier de langue, hors de vue-i18n. */
function label(locale: EmailLocale, key: string, params: Record<string, string> = {}): string {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], MESSAGES[locale].alerts)
  return typeof value === 'string' ? interpolate(value, params) : key
}

function alertText(notice: OpsAlertNotice, locale: EmailLocale, timeZone?: string): AlertText {
  const texts = MESSAGES[locale].alerts.codes[opsAlertKey(notice.code) as keyof typeof fr.opsAlerts.codes]
  const params = opsAlertParams(notice.code, notice.data, {
    locale,
    label: (key, values) => label(locale, key, values),
    date: iso => formatExpiry(new Date(iso), locale, timeZone),
  })
  return { title: texts.title, text: interpolate(texts.text, params), advice: texts.advice }
}

/** Une ligne lisible pour le webhook (`data.message`) : un relais la recopie telle quelle dans une messagerie. */
export function opsMessage(notice: OpsAlertNotice, locale: EmailLocale): string {
  const { title, text } = alertText(notice, locale, 'UTC')
  const message = interpolate(MESSAGES[locale].mail.opsAlerts.message[notice.kind], { title })
  return notice.kind === 'resolved' ? message : `${message} ${text}`
}

export function opsTestMessage(locale: EmailLocale): string {
  return MESSAGES[locale].mail.opsAlerts.test.message
}

interface Page {
  locale: EmailLocale
  subject: string
  heading: string
  /** Paragraphes et alertes, déjà en HTML. */
  body: string
  footer: string
}

function page({ locale, subject, heading, body, footer }: Page): string {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#f4f5f7;color:#1f2937;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(subject)}" lang="${locale}" style="max-width:560px;margin:0 auto;padding:32px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${escapeHtml(heading)}</h1>
${body}${footer}</div>
</body>
</html>
`
}

const PARAGRAPH = 'margin:0 0 16px;font-size:15px;line-height:1.6;'
const SMALL = 'margin:0;font-size:13px;line-height:1.6;color:#4b5563;'

function button(link: string, text: string): string {
  return `<p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;background-color:#1d4ed8;color:#ffffff;font-weight:600;text-decoration:none;border-radius:8px;">${escapeHtml(text)}</a></p>
`
}

export interface OpsAlertMailInput {
  locale: EmailLocale
  to: string
  /** Origine de l'installation, sans barre finale ; vide si inconnue : pas de lien. */
  site: string
  notices: readonly OpsAlertNotice[]
}

const SECTIONS = ['opened', 'reminder', 'resolved'] as const

export function opsAlertMail({ locale, to, site, notices }: OpsAlertMailInput): MailMessage {
  const texts = MESSAGES[locale].mail
  const kind = texts.opsAlerts
  const values = { app: MESSAGES[locale].app, site: site || MESSAGES[locale].app }
  const t = (template: string, params: Record<string, string> = {}) => interpolate(template, { ...values, ...params })
  const items = SECTIONS.flatMap(section => notices.filter(notice => notice.kind === section).map(notice => ({ section, notice, ...alertText(notice, locale) })))
  // Objet : les alertes de la première section (nouvelles, sinon en cours, sinon résolues) ; leur titre ou leur nombre.
  const lead = items[0]!.section
  const leading = items.filter(item => item.section === lead)
  const subject = leading.length === 1
    ? t(kind.subject[lead], { title: leading[0]!.title })
    : t(kind.subjectMany[lead], { count: String(leading.length) })
  const when = (notice: OpsAlertNotice) => notice.kind === 'resolved' && notice.resolvedAt
    ? t(kind.dates.resolved, { opened: formatExpiry(notice.openedAt, locale), resolved: formatExpiry(notice.resolvedAt, locale) })
    : t(kind.dates.open, { opened: formatExpiry(notice.openedAt, locale) })
  const link = site ? `${site}/admin/settings#monitoring` : ''
  const account = site ? `${site}/admin/account` : ''

  const text = [
    t(texts.greeting),
    '',
    ...SECTIONS.flatMap((section) => {
      const group = items.filter(item => item.section === section)
      if (group.length === 0) return []
      return [t(kind.sections[section]), '', ...group.flatMap(item => [
        `- ${item.title}`,
        ...(section === 'resolved' ? [] : [`  ${item.text}`, `  ${item.advice}`]),
        `  ${when(item.notice)}`,
        '',
      ])]
    }),
    ...(link ? [t(kind.textAction), link, ''] : []),
    t(kind.unsubscribe),
    ...(account ? [account] : []),
    '',
    t(texts.signature),
  ].join('\n')

  const block = ({ section, notice, ...item }: (typeof items)[number]) => `<li style="margin:0 0 16px;font-size:15px;line-height:1.6;"><strong>${escapeHtml(item.title)}</strong>${section === 'resolved' ? '' : `<br>${escapeHtml(item.text)}<br>${escapeHtml(item.advice)}`}<br><span style="font-size:13px;color:#4b5563;">${escapeHtml(when(notice))}</span></li>
`
  const body = `<p style="${PARAGRAPH}">${escapeHtml(t(texts.greeting))}</p>
${SECTIONS.map((section) => {
  const group = items.filter(item => item.section === section)
  return group.length ? `<h2 style="margin:24px 0 8px;font-size:16px;line-height:1.4;">${escapeHtml(t(kind.sections[section]))}</h2>\n<ul style="margin:0;padding:0 0 0 20px;">\n${group.map(block).join('')}</ul>\n` : ''
}).join('')}${link ? button(link, kind.action) : ''}`
  const footer = `<p style="${SMALL}">${escapeHtml(t(kind.unsubscribe))}${account ? ` <a href="${escapeHtml(account)}" style="color:#1d4ed8;">${escapeHtml(texts.statsReport.accountLink)}</a>` : ''}</p>
<p style="margin:8px 0 0;font-size:13px;color:#6b7280;">${escapeHtml(t(texts.signature))}</p>
`
  return { to, subject, text, html: page({ locale, subject, heading: t(kind.heading), body, footer }) }
}

export function opsAlertTestMail({ locale, to, site }: Omit<OpsAlertMailInput, 'notices'>): MailMessage {
  const texts = MESSAGES[locale].mail
  const kind = texts.opsAlerts.test
  const t = (template: string) => interpolate(template, { app: MESSAGES[locale].app, site: site || MESSAGES[locale].app })
  const subject = t(kind.subject)
  const text = [t(texts.greeting), '', t(kind.intro), '', t(texts.signature)].join('\n')
  const body = `<p style="${PARAGRAPH}">${escapeHtml(t(texts.greeting))}</p>
<p style="${PARAGRAPH}">${escapeHtml(t(kind.intro))}</p>
`
  const footer = `<p style="margin:8px 0 0;font-size:13px;color:#6b7280;">${escapeHtml(t(texts.signature))}</p>
`
  return { to, subject, text, html: page({ locale, subject, heading: t(kind.heading), body, footer }) }
}
