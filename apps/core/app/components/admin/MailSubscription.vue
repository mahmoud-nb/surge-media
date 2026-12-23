<script setup lang="ts">
/**
 * « Mon compte » › abonnements du compte connecté aux e-mails du serveur : rapport mensuel des statistiques
 * (architecture-analytics, AN-4) et alertes d'exploitation (architecture-supervision § 5.3, administrateurs), dans la
 * langue de l'interface au moment de s'abonner. Compte de démonstration : lecture seule.
 */
import { Mail, MailX } from '@lucide/vue'

const props = defineProps<{
  /** Textes `account.<kind>` et route de l'abonnement. */
  kind: 'report' | 'alerts'
  id?: string
}>()

const ENDPOINTS = { report: '/api/admin/account/stats-report', alerts: '/api/admin/account/ops-alerts' } as const
const endpoint = ENDPOINTS[props.kind]
const titleId = useId()

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const { user } = useAuth()
const demo = useDemoInfo()
const { errorFallback } = useDemoErrors()

const { data, error: loadError, refresh } = await useApiFetch(endpoint)
const status = ref<{ variant: 'success' | 'error', message: string } | null>(null)
const saving = ref<'subscribe' | 'language' | null>(null)
const readOnly = computed(() => demo.value?.protectedAccount ?? false)
const reportLocale = computed(() => (locale.value === 'en' ? 'en' : 'fr'))

async function save(action: 'subscribe' | 'language', enabled: boolean) {
  if (saving.value) return
  status.value = null
  saving.value = action
  try {
    data.value = await $api(endpoint, { method: 'PUT', body: { enabled, locale: reportLocale.value } })
    const message = action === 'language' ? 'languageDone' : enabled ? 'subscribedDone' : 'unsubscribedDone'
    status.value = { variant: 'success', message: t(`account.${props.kind}.${message}`) }
  }
  catch (error) {
    const unavailable = apiError(error).code === 'MAIL_NOT_CONFIGURED'
    status.value = { variant: 'error', message: unavailable ? t(`account.${props.kind}.unavailable`) : errorFallback(error) }
  }
  finally {
    saving.value = null
  }
}
</script>

<template>
  <section :id="id" :aria-labelledby="titleId" class="mt-12 grid max-w-3xl scroll-mt-6 gap-4">
    <div class="grid gap-1">
      <div class="flex flex-wrap items-center gap-3">
        <h2 :id="titleId" class="text-xl font-semibold text-foreground">
          {{ t(`account.${kind}.title`) }}
        </h2>
        <UiBadge v-if="data" :variant="data.enabled ? 'success' : 'neutral'">
          {{ data.enabled ? t(`account.${kind}.statusOn`) : t(`account.${kind}.statusOff`) }}
        </UiBadge>
      </div>
      <p class="text-sm text-muted-foreground">
        {{ t(`account.${kind}.description`, { email: user?.email ?? '' }) }}
      </p>
    </div>

    <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'">
      {{ status.message }}
    </UiAlert>

    <UiAlert v-if="loadError" variant="error" live="assertive" :title="t('common.unexpectedError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>
    <div v-else-if="data" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <UiAlert v-if="readOnly" variant="info">
        {{ t('demo.errors.readOnly.user') }}
      </UiAlert>
      <UiAlert v-else-if="!data.available" variant="info">
        {{ t(`account.${kind}.unavailable`) }}
      </UiAlert>
      <p class="text-sm text-muted-foreground">
        {{ data.enabled ? t(`account.${kind}.language.${data.locale ?? 'fr'}`) : t(`account.${kind}.first`) }}
      </p>
      <div v-if="!readOnly && (data.available || data.enabled)" class="flex flex-wrap gap-3">
        <UiButton :variant="data.enabled ? 'outline' : 'primary'" :loading="saving === 'subscribe'" @click="save('subscribe', !data.enabled)">
          <component :is="data.enabled ? MailX : Mail" aria-hidden="true" />
          {{ data.enabled ? t(`account.${kind}.unsubscribe`) : t(`account.${kind}.subscribe`) }}
        </UiButton>
        <UiButton v-if="data.enabled && data.available && data.locale !== reportLocale" variant="ghost" :loading="saving === 'language'" @click="save('language', true)">
          {{ t(`account.${kind}.useLanguage`) }}
        </UiButton>
      </div>
    </div>
  </section>
</template>
