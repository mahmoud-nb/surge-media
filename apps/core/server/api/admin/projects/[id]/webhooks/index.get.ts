import { listWebhooks } from '../../../../../lib/webhooks/endpoints'
import { secretKeyMaterial, useWebhookSettings } from '../../../../../lib/webhooks/settings'

/**
 * GET /api/admin/projects/:id/webhooks — destinations du projet (portée project:credentials) et état du service :
 * `enabled` (faux : réglage NUXT_WEBHOOKS_ENABLED=off ou démo, `disabledBy`), `internalNetworks` (réseaux internes
 * ouverts par l'exploitant : http:// permis vers eux), `keyMissing` (clé de chiffrement absente : création impossible).
 */
export default defineEventHandler(async (event) => {
  const access = await requireSpaceAccess(event, spaceFor(getRouterParam(event, 'id')), 'project:credentials')
  const settings = useWebhookSettings()
  return {
    webhooks: await listWebhooks(access.project!.id),
    service: {
      enabled: settings.enabled,
      disabledBy: settings.disabledBy,
      internalNetworks: settings.allowed !== null,
      keyMissing: !secretKeyMaterial(),
    },
  }
})
