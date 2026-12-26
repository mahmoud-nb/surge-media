/**
 * Confirmation de l'identité avant une action sensible (« mode sudo », shared/utils/auth.ts) : par le mot de passe ou,
 * pour un compte relié, chez le fournisseur d'identité (SSO). `run(action)` exécute l'action ; si l'API répond
 * 403 REAUTH_REQUIRED, la boîte de dialogue <AdminReauthDialog> (mise en page d'administration) demande la
 * confirmation, puis l'action est rejouée une fois. Si l'utilisateur annule, `run` lève ReauthCancelledError :
 * l'appelant se contente alors de ne rien afficher (isReauthCancelled).
 *
 *   try { await reauth.run(() => $api('/api/admin/tokens', { method: 'POST', body })) }
 *   catch (error) { if (isReauthCancelled(error)) return; … }
 */

export class ReauthCancelledError extends Error {
  constructor() {
    super('Password confirmation cancelled')
    this.name = 'ReauthCancelledError'
  }
}

export function isReauthCancelled(error: unknown): boolean {
  return error instanceof ReauthCancelledError
}

/** Façons de confirmer proposées à ce compte ; `name` : fournisseur d'identité. */
export interface ReauthMethods {
  password: boolean
  sso: boolean
  name: string | null
}

// Demande en cours (navigateur uniquement : les actions ne s'exécutent jamais au rendu serveur).
let pending: ((confirmed: boolean) => void) | null = null

export function useReauth() {
  const { $api } = useNuxtApp()
  const open = useState('reauth-open', () => false)
  const methods = useState<ReauthMethods>('reauth-methods', () => ({ password: true, sso: false, name: null }))

  async function request(): Promise<boolean> {
    // Relu à chaque demande, avant d'ouvrir le dialogue : le focus va d'emblée au bon contrôle.
    try {
      const { confirm, name } = await $api('/api/auth/sso/link')
      methods.value = { password: confirm.password, sso: confirm.sso, name }
    }
    catch {
      methods.value = { password: true, sso: false, name: null }
    }
    // Contrôles à jour dans la page avant l'ouverture, sinon le focus viserait ceux de la demande précédente.
    await nextTick()
    pending?.(false)
    return new Promise((resolve) => {
      pending = resolve
      open.value = true
    })
  }

  /** Termine la demande : true = identité confirmée, false = annulée. */
  function settle(confirmed: boolean) {
    const resolve = pending
    pending = null
    open.value = false
    resolve?.(confirmed)
  }

  async function run<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action()
    }
    catch (error) {
      if (apiError(error).code !== 'REAUTH_REQUIRED') throw error
      if (!(await request())) throw new ReauthCancelledError()
      return action()
    }
  }

  return { open, methods, run, settle }
}
