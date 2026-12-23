import { webhookSecretBytes } from '../webhooks/signature'
import type { LogFunction } from '../log'

/**
 * Webhook d'exploitation (.claude/architecture-supervision.md § 5.3) : `NUXT_ALERTS_WEBHOOK_URL` et
 * `NUXT_ALERTS_WEBHOOK_SECRET`. L'adresse vient de l'exploitant, pas d'un compte : réseaux internes et `http://` permis.
 * Sans secret valable, rien ne part : un message non signé apprendrait au destinataire à ne pas vérifier. Mode démo :
 * aucun envoi. Fonction pure, commune au serveur (settings.ts) et à `surge-media diagnose`.
 */

/** Octets d'un secret au moins (Standard Webhooks : 24 à 64). */
export const OPS_SECRET_MIN_BYTES = 24

export type OpsWebhookDisabledReason = 'unset' | 'demo' | 'url_invalid' | 'secret_missing' | 'secret_invalid'

export interface OpsWebhookSettings {
  /** null : aucun envoi (voir `disabledBy`). */
  target: { url: string, secret: string } | null
  /** Origine seule, pour l'interface et le diagnostic : le chemin d'un webhook vaut souvent mot de passe. */
  origin: string | null
  disabledBy: OpsWebhookDisabledReason | null
}

export function resolveOpsWebhook(config: { webhookUrl?: unknown, webhookSecret?: unknown } | undefined, demo: boolean, warn: LogFunction = () => {}): OpsWebhookSettings {
  const raw = String(config?.webhookUrl ?? '').trim()
  const secret = String(config?.webhookSecret ?? '').trim()
  if (!raw) return { target: null, origin: null, disabledBy: 'unset' }
  if (demo) return { target: null, origin: null, disabledBy: 'demo' }
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    warn('ops.webhook.url_invalid')
    return { target: null, origin: null, disabledBy: 'url_invalid' }
  }
  const { origin } = url
  if (!secret) {
    warn('ops.webhook.secret_missing')
    return { target: null, origin, disabledBy: 'secret_missing' }
  }
  if (webhookSecretBytes(secret).length < OPS_SECRET_MIN_BYTES) {
    warn('ops.webhook.secret_invalid', { min: OPS_SECRET_MIN_BYTES })
    return { target: null, origin, disabledBy: 'secret_invalid' }
  }
  return { target: { url: url.href, secret }, origin, disabledBy: null }
}
