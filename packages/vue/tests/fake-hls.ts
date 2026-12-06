/**
 * Faux hls.js des tests des composants (alias de vitest.config.ts) : enregistre chaque lecteur créé, sa
 * configuration et ses appels ; `fail()` simule une erreur fatale.
 */
export const hlsInstances: FakeHls[] = []

export default class FakeHls {
  static isSupported = () => true
  static Events = { ERROR: 'hlsError' }
  calls: string[] = []
  private listener: ((event: string, data: object) => void) | null = null

  constructor(public config: Record<string, unknown> = {}) {
    hlsInstances.push(this)
  }

  loadSource(url: string) {
    this.calls.push(`load ${url}`)
  }

  attachMedia() {
    this.calls.push('attach')
  }

  on(_event: string, listener: (event: string, data: object) => void) {
    this.listener = listener
  }

  destroy() {
    this.calls.push('destroy')
  }

  fail() {
    this.listener?.('hlsError', { fatal: true, details: 'manifestLoadError' })
  }
}
