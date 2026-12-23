import { hostname } from 'node:os'
import { logLocale } from '#shared/log'
import { configureLog, log, resolveLogSettings } from '../lib/log'
import { captureConsole, captureProcessWarnings } from '../lib/log/capture'
import { isWorkerRole } from '../lib/video-processing/settings'
import { SURGE_MEDIA_VERSION } from '../utils/version'

/**
 * Journaux (.claude/architecture-supervision.md § 3) : premier greffon chargé (ordre alphabétique), pour que tout ce
 * que les autres écrivent suive NUXT_LOG_FORMAT, NUXT_LOG_LEVEL et SURGE_MEDIA_LANG. En développement, `console` reste
 * celui de Nuxt (erreurs mises en forme dans le terminal).
 */
export default defineNitroPlugin(() => {
  if (import.meta.prerender) return
  const problems: Parameters<NonNullable<Parameters<typeof resolveLogSettings>[1]>>[0][] = []
  const settings = resolveLogSettings(useRuntimeConfig().log as Record<string, unknown> | undefined, problem => problems.push(problem))
  configureLog({ ...settings, locale: logLocale(process.env.SURGE_MEDIA_LANG) }, { version: SURGE_MEDIA_VERSION, instance: hostname() })
  if (!import.meta.dev) {
    captureConsole()
    if (settings.format === 'json') captureProcessWarnings()
  }
  for (const problem of problems) log.warn('config.value.unknown', problem)
  // Rôle lu ensuite : ses propres avertissements de configuration sont déjà au bon format.
  configureLog({}, { version: SURGE_MEDIA_VERSION, role: isWorkerRole() ? 'worker' : 'web', instance: hostname() })
})
