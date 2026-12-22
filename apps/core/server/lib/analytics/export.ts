import {
  ANALYTICS_DIMENSIONS,
  MEDIA_COUNTERS,
  SPACE_COUNTERS,
  STATS_EXPORT_MAX_MEDIA,
  type AnalyticsPeriod,
  type StatsExport,
  type TopMediaSort,
} from '#shared/utils/analytics'
import type { MediaKind } from '#shared/utils/media'
import type { EmailLocale } from '#shared/utils/users'
import { apiBreakdownValue, apiPeriodLabel } from './api-read'
import { mediaSpace } from './collector'
import { readBreakdown, readStatsSeries, readTopMedia, type StatsRange, type StatsScope } from './read'
import { chunk } from './sql'

/**
 * Export CSV des statistiques (architecture-analytics § 9.2, AN-4), fait pour un tableur : UTF-8 avec BOM, fins de ligne
 * CRLF, séparateur « ; » en français et « , » en anglais (Excel suit la langue du système). En-têtes et valeurs
 * spéciales identiques à ceux de l'API v1, dans les deux langues : un même traitement relit les deux fichiers.
 */

export type CsvValue = string | number | null

const SEPARATORS: Record<EmailLocale, string> = { fr: ';', en: ',' }

/**
 * Champ d'un tableur. Un texte qui commence par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot serait exécuté
 * comme une formule (titre ou nom de fichier envoyé par un tiers) : une apostrophe le neutralise.
 */
export function spreadsheetField(value: CsvValue, separator: string): string {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /["\r\n]/.test(text) || text.includes(separator) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text
}

export function spreadsheetCsv(rows: readonly (readonly CsvValue[])[], locale: EmailLocale): string {
  const separator = SEPARATORS[locale]
  return `\uFEFF${rows.map(row => `${row.map(value => spreadsheetField(value, separator)).join(separator)}\r\n`).join('')}`
}

/** `surge-media-statistics-<espace>-<contenu>-<période>.csv` : ASCII, sans nom de projet. */
export function exportFileName(space: string, content: StatsExport, period: AnalyticsPeriod): string {
  return `surge-media-statistics-${space.replace(/[^\w-]/g, '')}-${content}-${period}.csv`
}

async function seriesRows(scope: StatsScope, range: StatsRange): Promise<CsvValue[][]> {
  const { series } = await readStatsSeries(scope, range)
  return [
    ['period', ...SPACE_COUNTERS],
    ...series.map(point => [apiPeriodLabel(range.interval, point.key), ...SPACE_COUNTERS.map(counter => point[counter])]),
  ]
}

/** Médias du classement ; titre et nom vides pour un média supprimé, ou parti dans un espace que le compte ne lit pas. */
async function mediaRows(scope: StatsScope, range: StatsRange, sort: TopMediaSort, kind?: MediaKind): Promise<CsvValue[][]> {
  const rows = await readTopMedia(scope, range, sort, STATS_EXPORT_MAX_MEDIA, 0, kind)
  const prisma = await usePrisma()
  const details = new Map<string, { title: string | null, originalName: string, kind: string, projectId: string | null }>()
  for (const ids of chunk(rows.map(row => row.mediaId))) {
    const found = await prisma.media.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, originalName: true, kind: true, projectId: true } })
    for (const { id, ...media } of found) {
      if (scope === null || scope.includes(mediaSpace(media.projectId))) details.set(id, media)
    }
  }
  return [
    ['mediaId', 'title', 'fileName', 'kind', 'space', ...MEDIA_COUNTERS],
    ...rows.map((row) => {
      const media = details.get(row.mediaId)
      return [
        row.mediaId,
        media?.title ?? null,
        media?.originalName ?? null,
        media?.kind.toLowerCase() ?? null,
        media ? media.projectId ?? 'library' : null,
        ...MEDIA_COUNTERS.map(counter => row[counter]),
      ]
    }),
  ]
}

async function breakdownRows(scope: StatsScope, range: StatsRange): Promise<CsvValue[][]> {
  const rows: CsvValue[][] = [['dimension', 'value', 'requests', 'bytes']]
  for (const dimension of ANALYTICS_DIMENSIONS) {
    const { values } = await readBreakdown(scope, range, dimension, Number.POSITIVE_INFINITY)
    for (const row of values) rows.push([dimension, apiBreakdownValue(row.value), row.requests, row.bytes])
  }
  return rows
}

export async function buildStatsExport(scope: StatsScope, range: StatsRange, options: { content: StatsExport, sort: TopMediaSort, kind?: MediaKind, locale: EmailLocale }): Promise<string> {
  const rows = options.content === 'media'
    ? await mediaRows(scope, range, options.sort, options.kind)
    : options.content === 'breakdowns'
      ? await breakdownRows(scope, range)
      : await seriesRows(scope, range)
  return spreadsheetCsv(rows, options.locale)
}
