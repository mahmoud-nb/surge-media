import type { DatabaseProvider } from '#shared/database'

/**
 * SQL additif des statistiques (architecture-analytics § 6.3, AN4) : une instruction `INSERT` de plusieurs lignes
 * qui ajoute ses compteurs à ceux d'une ligne existante. Additif : plusieurs processus ou instances écrivent les
 * mêmes tranches sans verrou applicatif. Fonction pure ; les valeurs passent toujours en paramètres.
 *
 *   SQLite, PostgreSQL : INSERT … ON CONFLICT (clé) DO UPDATE SET c = "T".c + excluded.c
 *   MySQL, MariaDB     : INSERT … ON DUPLICATE KEY UPDATE c = c + VALUES(c)
 *     (`VALUES()` est dépréciée par MySQL 8.0.20 mais seule commune avec MariaDB, qui n'a pas l'alias `AS new`)
 */

export interface IncrementTable {
  table: string
  keys: readonly string[]
  counters: readonly string[]
}

export type SqlValue = string | number

export interface SqlStatement {
  sql: string
  params: SqlValue[]
}

/** Lignes au plus par instruction (verrou d'écriture de SQLite tenu le temps d'un lot). */
export const ROWS_PER_STATEMENT = 500

export function quoteIdentifier(provider: DatabaseProvider, name: string): string {
  return provider === 'mysql' ? `\`${name}\`` : `"${name}"`
}

/** Marqueur du paramètre n (1, 2…) : `$n` pour PostgreSQL, `?` ailleurs. */
function placeholder(provider: DatabaseProvider, index: number): string {
  return provider === 'postgresql' ? `$${index}` : '?'
}

/**
 * Lignes de même clé fusionnées (compteurs additionnés), dans l'ordre de leur première apparition. PostgreSQL
 * refuse qu'une instruction `ON CONFLICT DO UPDATE` touche deux fois la même ligne (« cannot affect row a second
 * time ») : le cumul de plusieurs jours d'un même mois en produit, contrairement au vidage (clés déjà uniques).
 */
export function mergeIncrementRows(spec: IncrementTable, rows: readonly (readonly SqlValue[])[]): SqlValue[][] {
  const columns = spec.keys.length + spec.counters.length
  const merged = new Map<string, SqlValue[]>()
  for (const row of rows) {
    if (row.length !== columns) throw new TypeError(`${spec.table}: ${columns} values expected, ${row.length} given`)
    const key = JSON.stringify(row.slice(0, spec.keys.length))
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, [...row])
      continue
    }
    for (let index = spec.keys.length; index < columns; index++) existing[index] = Number(existing[index]) + Number(row[index])
  }
  return [...merged.values()]
}

/**
 * Instruction additive pour `rows` (valeurs dans l'ordre `keys` puis `counters`), lignes de même clé fusionnées
 * (mergeIncrementRows). Lignes vides : null.
 */
export function buildIncrementStatement(provider: DatabaseProvider, spec: IncrementTable, rows: readonly (readonly SqlValue[])[]): SqlStatement | null {
  if (rows.length === 0) return null
  const q = (name: string) => quoteIdentifier(provider, name)
  const columns = [...spec.keys, ...spec.counters]
  const params: SqlValue[] = []
  const tuples: string[] = []
  for (const row of mergeIncrementRows(spec, rows)) {
    tuples.push(`(${row.map((value) => {
      params.push(value)
      return placeholder(provider, params.length)
    }).join(', ')})`)
  }
  const head = `INSERT INTO ${q(spec.table)} (${columns.map(q).join(', ')}) VALUES ${tuples.join(', ')}`
  const updates = provider === 'mysql'
    ? spec.counters.map(counter => `${q(counter)} = ${q(counter)} + VALUES(${q(counter)})`)
    : spec.counters.map(counter => `${q(counter)} = ${q(spec.table)}.${q(counter)} + excluded.${q(counter)}`)
  const tail = provider === 'mysql'
    ? `ON DUPLICATE KEY UPDATE ${updates.join(', ')}`
    : `ON CONFLICT (${spec.keys.map(q).join(', ')}) DO UPDATE SET ${updates.join(', ')}`
  return { sql: `${head} ${tail}`, params }
}

/**
 * Dernière diffusion (AN13) : `lastServedHour` avancé à `hour` pour ces médias, sans toucher `updatedAt` (ETag des
 * listes) ; jamais reculé (un lot en retard n'efface pas une heure plus récente).
 */
export function buildLastServedStatement(provider: DatabaseProvider, ids: readonly string[], hour: number): SqlStatement | null {
  if (ids.length === 0) return null
  const q = (name: string) => quoteIdentifier(provider, name)
  const params: SqlValue[] = [hour]
  const marks = ids.map((id) => {
    params.push(id)
    return placeholder(provider, params.length)
  })
  params.push(hour)
  const last = placeholder(provider, params.length)
  return {
    sql: `UPDATE ${q('Media')} SET ${q('lastServedHour')} = ${placeholder(provider, 1)} WHERE ${q('id')} IN (${marks.join(', ')}) AND (${q('lastServedHour')} IS NULL OR ${q('lastServedHour')} < ${last})`,
    params,
  }
}

export interface TopMediaQuery {
  /** Compteurs additionnés, dont celui du classement. */
  counters: readonly string[]
  sort: string
  /** Genre des médias (`Media.kind`). */
  kind: string
  /** Espaces lus ; null = tous. */
  spaces: readonly string[] | null
  days: { from: number, to: number }
  months: { from: number, to: number } | null
  limit: number
  skip: number
}

/**
 * Classement des médias d'un genre : `MediaUsage` n'a ni genre, ni lien avec `Media` (statistiques gardées après une
 * suppression), donc une sous-requête. Un média supprimé n'a plus de genre ; un média parti dans un autre espace que ceux
 * lus est écarté aussi : sa présence révélerait son genre. Genre écrit en clair : PostgreSQL ne compare pas un paramètre
 * texte à une énumération.
 */
export function buildTopMediaStatement(provider: DatabaseProvider, query: TopMediaQuery): SqlStatement {
  if (!/^[A-Z]+$/.test(query.kind)) throw new TypeError(`Invalid media kind: ${query.kind}`)
  const q = (name: string) => quoteIdentifier(provider, name)
  const params: SqlValue[] = []
  const mark = (value: SqlValue) => {
    params.push(value)
    return placeholder(provider, params.length)
  }
  const list = (values: readonly string[]) => values.map(mark).join(', ')
  const slice = (bucket: string, { from, to }: { from: number, to: number }) => `(${q('bucket')} = ${mark(bucket)} AND ${q('period')} >= ${mark(from)} AND ${q('period')} <= ${mark(to)})`

  // Dans l'ordre du texte : MySQL et SQLite numérotent leurs `?` par position.
  const where = [`(${[slice('day', query.days), ...(query.months ? [slice('month', query.months)] : [])].join(' OR ')})`]
  const media = [`${q('kind')} = '${query.kind}'`]
  if (query.spaces) {
    where.push(`${q('space')} IN (${list(query.spaces)})`)
    const projects = query.spaces.filter(space => space.startsWith('project:')).map(space => space.slice('project:'.length))
    const owners = [
      ...(query.spaces.includes('library') ? [`${q('projectId')} IS NULL`] : []),
      ...(projects.length > 0 ? [`${q('projectId')} IN (${list(projects)})`] : []),
    ]
    media.push(`(${owners.join(' OR ')})`)
  }
  where.push(`${q('mediaId')} IN (SELECT ${q('id')} FROM ${q('Media')} WHERE ${media.join(' AND ')})`)
  return {
    sql: [
      `SELECT ${[q('mediaId'), ...query.counters.map(counter => `SUM(${q(counter)}) AS ${q(counter)}`)].join(', ')}`,
      `FROM ${q('MediaUsage')} WHERE ${where.join(' AND ')}`,
      `GROUP BY ${q('mediaId')} ORDER BY SUM(${q(query.sort)}) DESC, ${q('mediaId')} ASC`,
      `LIMIT ${Math.trunc(query.limit)} OFFSET ${Math.trunc(query.skip)}`,
    ].join(' '),
    params,
  }
}

/** Découpe en lots de `size`. */
export function chunk<T>(items: readonly T[], size = ROWS_PER_STATEMENT): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

/** Oubli de toutes les dernières diffusions (effacement complet), sans toucher à `updatedAt`. */
export function buildClearLastServedStatement(provider: DatabaseProvider): SqlStatement {
  const column = quoteIdentifier(provider, 'lastServedHour')
  return { sql: `UPDATE ${quoteIdentifier(provider, 'Media')} SET ${column} = NULL WHERE ${column} IS NOT NULL`, params: [] }
}
