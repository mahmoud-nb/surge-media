<script setup lang="ts">
/**
 * Réglages › Supervision › Alertes (.claude/architecture-supervision.md § 5.4) : qui est prévenu, alertes ouvertes et
 * dernières résolues, message d'essai (mode sudo). Les conditions et leurs seuils ne se règlent pas ici.
 */
import { BellRing, CircleCheck, Send, TriangleAlert } from '@lucide/vue'
import type { OperationsAlertCode, OpsAlertData } from '#shared/utils/ops-alerts'

interface AlertSummary {
  id: string
  code: OperationsAlertCode
  data: OpsAlertData
  openedAt: string
  notifiedAt: string | null
  resolvedAt: string | null
}

const props = defineProps<{
  alerts: {
    open: AlertSummary[]
    resolved: AlertSummary[]
    mail: { enabled: boolean, subscribers: number }
    webhook: { origin: string | null, disabledBy: string | null }
    notified: boolean
  }
}>()

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const { user } = useAuth()
const reauth = useReauth()
const demo = useDemoInfo()
const { errorFallback } = useDemoErrors()
const { alertText, when } = useOpsAlerts()
const ids = { title: useId(), open: useId(), resolved: useId(), hint: useId() }

const open = computed(() => props.alerts.open.map(alert => ({ ...alert, ...alertText(alert) })))
const resolved = computed(() => props.alerts.resolved.map(alert => ({ ...alert, title: alertText(alert).title })))
/** Réglage du webhook à corriger : signalé, à la différence d'un webhook simplement absent. */
const webhookProblem = computed(() => props.alerts.webhook.disabledBy !== null && !['unset', 'demo'].includes(props.alerts.webhook.disabledBy))

const testing = ref(false)
const result = ref<{ variant: 'success' | 'error', lines: string[] } | null>(null)

async function sendTest() {
  if (testing.value) return
  testing.value = true
  result.value = null
  try {
    const { mail, webhook } = await reauth.run(() => $api('/api/admin/settings/monitoring/test', { method: 'POST', body: { locale: locale.value === 'en' ? 'en' : 'fr' } }))
    result.value = {
      variant: mail.status === 'failed' || webhook.status === 'failed' ? 'error' : 'success',
      lines: [
        t(`settings.monitoring.alerts.test.mail.${mail.status}`, { email: user.value?.email ?? '' }),
        webhook.status === 'failed' && webhook.httpStatus === null
          ? t('settings.monitoring.alerts.test.webhook.unreachable')
          : t(`settings.monitoring.alerts.test.webhook.${webhook.status}`, { status: webhook.httpStatus ?? '' }),
      ],
    }
  }
  catch (error) {
    if (!isReauthCancelled(error)) result.value = { variant: 'error', lines: [errorFallback(error)] }
  }
  finally {
    testing.value = false
  }
}
</script>

<template>
  <section :aria-labelledby="ids.title" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
    <div class="grid gap-1">
      <h3 :id="ids.title" class="flex items-center gap-2 text-lg font-semibold text-foreground">
        <BellRing class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        {{ t('settings.monitoring.alerts.title') }}
      </h3>
      <p class="text-sm text-muted-foreground">
        {{ t('settings.monitoring.alerts.description') }}
      </p>
    </div>

    <UiAlert v-if="webhookProblem" variant="warning">
      {{ t(`settings.monitoring.alerts.webhook.disabledBy.${alerts.webhook.disabledBy}`) }}
    </UiAlert>

    <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div class="grid content-start gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.monitoring.alerts.mail.label') }}
        </dt>
        <dd class="grid gap-0.5 font-medium text-foreground">
          <template v-if="alerts.mail.enabled">
            {{ t('settings.monitoring.alerts.mail.subscribers', { count: alerts.mail.subscribers }, alerts.mail.subscribers) }}
            <NuxtLink to="/admin/account#ops-alerts" class="text-primary underline underline-offset-4">
              {{ t('settings.monitoring.alerts.mail.link') }}
            </NuxtLink>
          </template>
          <template v-else>
            {{ t('settings.monitoring.alerts.mail.unavailable') }}
          </template>
        </dd>
      </div>
      <div class="grid content-start gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.monitoring.alerts.webhook.label') }}
        </dt>
        <dd class="font-medium break-words text-foreground">
          {{ alerts.webhook.origin ?? t(`settings.monitoring.alerts.webhook.disabledBy.${alerts.webhook.disabledBy ?? 'unset'}`) }}
        </dd>
      </div>
    </dl>

    <div class="grid gap-3">
      <h4 :id="ids.open" class="text-base font-semibold text-foreground">
        {{ t('settings.monitoring.alerts.openTitle') }}
      </h4>
      <p v-if="!open.length" class="flex items-center gap-2 text-sm text-muted-foreground">
        <CircleCheck class="size-4 shrink-0 text-success" aria-hidden="true" />
        {{ t('settings.monitoring.alerts.none') }}
      </p>
      <ul v-else :aria-labelledby="ids.open" class="grid gap-3">
        <li v-for="alert in open" :key="alert.id" class="flex gap-3 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
          <TriangleAlert class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <div class="grid min-w-0 gap-1 text-foreground wrap-anywhere">
            <p class="font-medium">
              {{ alert.title }}
            </p>
            <p>{{ alert.text }}</p>
            <p>{{ alert.advice }}</p>
            <p>
              {{ t('settings.monitoring.alerts.since', { date: when(alert.openedAt) }) }}<template v-if="!alert.notifiedAt && !alerts.notified">
                · {{ t('settings.monitoring.alerts.silent') }}
              </template>
            </p>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="resolved.length" class="grid gap-2">
      <h4 :id="ids.resolved" class="text-base font-semibold text-foreground">
        {{ t('settings.monitoring.alerts.resolvedTitle') }}
      </h4>
      <ul :aria-labelledby="ids.resolved" class="divide-y divide-border text-sm">
        <li v-for="alert in resolved" :key="alert.id" class="flex flex-wrap justify-between gap-x-6 gap-y-0.5 py-2">
          <span class="font-medium text-foreground">{{ alert.title }}</span>
          <span class="text-muted-foreground">{{ t('settings.monitoring.alerts.period', { from: when(alert.openedAt), to: when(alert.resolvedAt!) }) }}</span>
        </li>
      </ul>
    </div>

    <div v-if="!demo?.enabled" class="grid gap-3 border-t border-border pt-4">
      <div class="flex flex-wrap items-center gap-3">
        <UiButton variant="outline" size="sm" :loading="testing" :aria-describedby="ids.hint" @click="sendTest">
          <Send aria-hidden="true" />
          {{ t('settings.monitoring.alerts.test.button') }}
        </UiButton>
        <p :id="ids.hint" class="text-sm text-muted-foreground">
          {{ t('settings.monitoring.alerts.test.hint') }}
        </p>
      </div>
      <UiAlert v-if="result" :variant="result.variant" :live="result.variant === 'error' ? 'assertive' : 'polite'" :title="t('settings.monitoring.alerts.test.title')">
        <p v-for="line in result.lines" :key="line">
          {{ line }}
        </p>
      </UiAlert>
    </div>
  </section>
</template>
