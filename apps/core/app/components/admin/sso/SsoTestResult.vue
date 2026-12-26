<script setup lang="ts">
/**
 * Résultat du dernier essai du SSO : réponse du fournisseur, ce que donnerait une connexion avec cette identité, points à
 * régler avant d'activer, et données reçues. C'est ici que se voient les erreurs de configuration.
 */
import type { SsoSettings } from '#shared/schemas/sso'
import type { SsoTestResult } from '#shared/utils/sso'

const props = defineProps<{
  result: Omit<SsoTestResult, 'userId'>
  settings: SsoSettings
}>()

const { t, locale } = useI18n()
const { failureMessage } = useSso()

const outcome = computed(() => {
  const value = props.result.outcome
  if (!value) return null
  if (value.action === 'refuse') return { ok: false, text: t('sso.test.outcomes.refuse', { reason: t(`sso.refusals.${value.reason}`) }) }
  return { ok: true, text: t(`sso.test.outcomes.${value.action}`, { account: value.account ?? '', role: t(`roles.${value.role}.label`) }) }
})

/** À régler, sans empêcher l'activation. */
const warnings = computed(() => {
  const { result, settings } = props
  if (!result.ok) return []
  const received = new Set(result.claims.map(claim => claim.name))
  return [
    result.outcome?.roleKept && t('sso.test.warnings.roleKept'),
    !result.emailTrusted && t(result.email ? 'sso.test.warnings.emailUntrusted' : 'sso.test.warnings.emailMissing'),
    !result.authTime && settings.reauth === 'login' && t('sso.test.warnings.noAuthTime'),
    settings.groupsClaim && !received.has(settings.groupsClaim.split('.')[0]!) && t('sso.test.warnings.groupsMissing', { claim: settings.groupsClaim }),
  ].filter((text): text is string => Boolean(text))
})
</script>

<template>
  <div class="grid gap-4">
    <p class="text-sm text-muted-foreground">
      <i18n-t keypath="sso.test.at" scope="global" tag="span">
        <template #date>
          <NuxtTime :datetime="result.at" :locale="locale" date-style="long" time-style="short" />
        </template>
      </i18n-t>
    </p>

    <UiAlert v-if="result.failure" variant="error" :title="t('sso.test.failed')">
      {{ failureMessage(result.failure.reason, result.failure.detail) }}
    </UiAlert>
    <template v-else>
      <UiAlert variant="success" :title="t('sso.test.succeeded')">
        {{ t('sso.test.succeededText') }}
      </UiAlert>
      <UiAlert v-if="outcome" :variant="outcome.ok ? 'info' : 'warning'" :title="t('sso.test.outcomeTitle')">
        {{ outcome.text }}
      </UiAlert>
      <UiAlert v-if="warnings.length" variant="warning" :title="t('sso.test.warningsTitle')">
        <ul class="grid list-disc gap-1 pl-4">
          <li v-for="warning in warnings" :key="warning">
            {{ warning }}
          </li>
        </ul>
      </UiAlert>

      <div class="overflow-x-auto rounded-lg border border-border" tabindex="0" role="region" :aria-label="t('sso.test.claims')">
        <table class="w-full text-left text-sm">
          <caption class="px-4 py-3 text-left font-medium text-foreground">
            {{ t('sso.test.claims') }}
            <span class="block font-normal text-muted-foreground">{{ t('sso.test.claimsHint') }}</span>
          </caption>
          <thead class="border-y border-border bg-muted text-foreground">
            <tr>
              <th scope="col" class="px-4 py-2 font-medium">
                {{ t('sso.test.claimName') }}
              </th>
              <th scope="col" class="px-4 py-2 font-medium">
                {{ t('sso.test.claimValue') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-for="claim in result.claims" :key="claim.name">
              <th scope="row" class="px-4 py-2 align-top font-mono text-xs font-medium text-foreground">
                {{ claim.name }}
              </th>
              <td class="px-4 py-2 font-mono text-xs break-all text-foreground">
                {{ claim.value }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>
