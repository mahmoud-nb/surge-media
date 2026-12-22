import { monthIso } from '#shared/utils/analytics'
import { formatBytes } from '#shared/utils/bytes'
import en from '../../../i18n/locales/en.json'
import fr from '../../../i18n/locales/fr.json'
import type { EmailLocale } from '../../../shared/utils/users'
import type { StatsReport } from '../analytics/report'
import { escapeHtml, interpolate } from './password-link'
import type { MailMessage } from './transport'

/**
 * E-mail du rapport mensuel des statistiques (architecture-analytics, AN-4) : totaux du mois et évolution, espaces et
 * médias les plus servis, dans la langue de l'abonnement. Aucune image distante ni lien de suivi. Module pur (testé),
 * comme password-link.ts.
 */

type Messages = { app: string, mail: typeof fr.mail }
const MESSAGES: Record<EmailLocale, Messages> = {
  fr: { app: fr.app.name, mail: fr.mail },
  en: { app: en.app.name, mail: en.mail },
}

export interface StatsReportMailInput {
  locale: EmailLocale
  to: string
  /** Origine de l'installation, sans barre finale ; vide si inconnue : pas de lien. */
  site: string
  report: StatsReport
}

/** Évolution en pourcentage signé (« +12 % ») ; null sans valeur le mois précédent. */
export function changeLabel(value: number, previous: number, locale: EmailLocale): string | null {
  if (previous <= 0) return null
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(value / previous - 1)
}

/** Titre d'un média ou nom d'un projet, sur une ligne et de longueur raisonnable. */
function oneLine(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

const CELL = 'padding:8px 0;border-bottom:1px solid #e5e7eb;font-size:14px;line-height:1.5;'
const NUMBER_CELL = `${CELL}padding-left:12px;text-align:right;white-space:nowrap;`

function table(title: string, headers: string[], rows: string[][], html: (value: string) => string = escapeHtml): string {
  const head = headers.map((header, index) => `<th scope="col" style="${index ? NUMBER_CELL : `${CELL}text-align:left;`}color:#4b5563;font-weight:500;">${escapeHtml(header)}</th>`).join('')
  const body = rows.map(row => `<tr>${row.map((value, index) => index
    ? `<td style="${NUMBER_CELL}">${escapeHtml(value)}</td>`
    : `<th scope="row" style="${CELL}text-align:left;font-weight:500;word-break:break-word;">${html(value)}</th>`).join('')}</tr>`).join('\n')
  return `<h2 style="margin:24px 0 4px;font-size:16px;line-height:1.4;">${escapeHtml(title)}</h2>
<table style="width:100%;border-collapse:collapse;">
<thead><tr>${head}</tr></thead>
<tbody>
${body}
</tbody>
</table>
`
}

export function statsReportMail(input: StatsReportMailInput): MailMessage {
  const { locale, report, site } = input
  const texts = MESSAGES[locale].mail
  const kind = texts.statsReport
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${monthIso(report.month)}-15T12:00:00Z`))
  const t = (template: string) => interpolate(template, { app: MESSAGES[locale].app, site, month })
  const number = (value: number) => new Intl.NumberFormat(locale).format(value)
  const bytes = (value: number) => formatBytes(value, locale)

  const { totals, previous } = report
  const lines = [
    { label: kind.rows.requests, key: 'requests', format: number },
    { label: kind.rows.bytes, key: 'bytes', format: bytes },
    { label: kind.rows.savedBytes, key: 'savedBytes', format: bytes },
    { label: kind.rows.streamStarts, key: 'streamStarts', format: number },
    { label: kind.rows.views, key: 'views', format: number },
    { label: kind.rows.plays, key: 'plays', format: number },
  ] as const
  // Streaming, vues et lectures : seulement quand l'installation en compte.
  const figures = lines
    .filter(({ key }) => key === 'requests' || key === 'bytes' || totals[key] > 0 || previous[key] > 0)
    .map(({ label, key, format }) => [label, format(totals[key]), changeLabel(totals[key], previous[key], locale) ?? kind.noChange])
  const spaces = report.spaces.map(space => [oneLine(space.name ?? kind.library), number(space.requests), bytes(space.bytes)])
  const media = report.media.map(item => ({ id: item.id, cells: [oneLine(item.title), number(item.requests)] }))

  const subject = t(kind.subject)
  const link = site ? `${site}/admin/stats` : ''
  const account = site ? `${site}/admin/account` : ''

  const text = [
    t(texts.greeting),
    '',
    t(kind.intro),
    '',
    ...figures.map(([label, value, change]) => interpolate(kind.textLine, { label: label!, value: value!, detail: change! })),
    ...(spaces.length ? ['', kind.spaces, ...spaces.map(([label, value, detail]) => interpolate(kind.textLine, { label: label!, value: value!, detail: detail! }))] : []),
    ...(media.length ? ['', kind.media, ...media.map(({ cells: [label, value] }) => interpolate(kind.textMedia, { label: label!, value: value! }))] : []),
    ...(link ? ['', t(kind.textAction), link] : []),
    '',
    t(kind.unsubscribe),
    ...(account ? [account] : []),
    '',
    t(texts.signature),
  ].join('\n')

  const h = (template: string) => escapeHtml(t(template))
  const titles = new Map(media.map(({ id, cells }) => [id, cells]))
  const mediaTable = media.length
    ? table(kind.media, [kind.columns.media, kind.rows.requests], media.map(({ id, cells }) => [id, cells[1]!]), (id) => {
        const title = escapeHtml(titles.get(id)![0]!)
        return site ? `<a href="${escapeHtml(`${site}/admin/media/${encodeURIComponent(id)}`)}" style="color:#1d4ed8;">${title}</a>` : title
      })
    : ''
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
<p style="margin:0;font-size:15px;line-height:1.6;">${h(kind.intro)}</p>
${table(kind.totals, [kind.columns.figure, kind.columns.value, kind.columns.change], figures)}${spaces.length ? table(kind.spaces, [kind.columns.space, kind.rows.requests, kind.rows.bytes], spaces) : ''}${mediaTable}${link
  ? `<p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;background-color:#1d4ed8;color:#ffffff;font-weight:600;text-decoration:none;border-radius:8px;">${h(kind.action)}</a></p>
`
  : ''}<p style="margin:24px 0 8px;font-size:13px;line-height:1.6;color:#4b5563;">${h(kind.unsubscribe)}${account ? ` <a href="${escapeHtml(account)}" style="color:#1d4ed8;">${h(kind.accountLink)}</a>` : ''}</p>
<p style="margin:0;font-size:13px;color:#6b7280;">${h(texts.signature)}</p>
</div>
</body>
</html>
`
  return { to: input.to, subject, text, html }
}
