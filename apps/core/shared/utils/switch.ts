/** on / off, et les écritures que destr transforme en booléen ou nombre (variables d'environnement). Absent ou inconnu : `fallback`. */
export function switchValue(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback
  const text = String(value).trim().toLowerCase()
  if (['off', 'false', '0', 'no'].includes(text)) return false
  if (['on', 'true', '1', 'yes'].includes(text)) return true
  return fallback
}
