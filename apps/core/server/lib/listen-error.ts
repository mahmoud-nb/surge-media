import type { LogEvent } from './log'

/**
 * Échec d'écoute du serveur (port déjà utilisé, interdit, hôte invalide) : événement du journal et ses champs,
 * `undefined` pour toute autre erreur. Utilisé par server/plugins/listen-error.ts ; la CLI a ses propres messages.
 */
export function listenFailure(error: unknown, worker: boolean): {
  event: Extract<LogEvent, `server.listen.${string}`>
  fields: { port: string | number, address: string, code: string }
} | undefined {
  const failure = error as NodeJS.ErrnoException & { port?: number, address?: string } | null
  if (!failure || typeof failure !== 'object' || failure.syscall !== 'listen') return undefined
  const port = failure.port ?? '?'
  const fields = { port, address: failure.address ? `${failure.address}:${port}` : `port ${port}`, code: failure.code ?? failure.message }
  if (failure.code === 'EADDRINUSE') return { event: worker ? 'server.listen.worker_port_busy' : 'server.listen.port_busy', fields }
  if (failure.code === 'EACCES') return { event: 'server.listen.port_denied', fields }
  return { event: 'server.listen.failed', fields }
}
