<script setup lang="ts">
/**
 * Réglages › Supervision (.claude/architecture-supervision.md § 4.8, § 5.4), lecture seule : alertes d'exploitation
 * (OpsAlerts.vue), état de l'envoi des traces OpenTelemetry par ce serveur (adresse sans jeton, dernier envoi,
 * opérations abandonnées), journaux et `/metrics`.
 * Tout se règle par des variables d'environnement.
 */
import { FileText, Gauge, Waypoints } from '@lucide/vue'

const { t, te, locale } = useI18n()
const ids = { traces: useId(), logs: useId(), metrics: useId() }
const { data, error, refresh, status } = await useApiFetch('/api/admin/settings/monitoring')

const tracing = computed(() => data.value?.tracing)
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const percent = (value: number) => new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 2 }).format(value)

/** Dernier envoi en échec : signalé seulement s'il est plus récent que le dernier envoi réussi. */
const failure = computed(() => {
  const state = tracing.value?.export
  if (!state?.lastError || (state.lastSuccessAt ?? 0) > state.lastError.at) return null
  const { reason } = state.lastError
  return te(`settings.monitoring.traces.reasons.${reason}`) ? t(`settings.monitoring.traces.reasons.${reason}`) : t('settings.monitoring.traces.reasons.other', { reason })
})
</script>

<template>
  <UiAlert v-if="error" variant="error" live="assertive" :title="t('settings.monitoring.loadError')">
    <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
      {{ t('common.retry') }}
    </UiButton>
  </UiAlert>

  <div v-else-if="data && tracing" class="grid max-w-3xl gap-6">
    <AdminOpsAlerts :alerts="data.alerts" />

    <section :aria-labelledby="ids.traces" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <div class="flex flex-wrap items-center gap-3">
        <h3 :id="ids.traces" class="flex items-center gap-2 text-lg font-semibold text-foreground">
          <Waypoints class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {{ t('settings.monitoring.traces.title') }}
        </h3>
        <UiBadge :variant="tracing.enabled ? 'success' : 'neutral'">
          {{ t(tracing.enabled ? 'settings.monitoring.on' : 'settings.monitoring.off') }}
        </UiBadge>
      </div>

      <p v-if="tracing.disabledBy" class="text-sm text-muted-foreground">
        {{ t(`settings.monitoring.traces.disabledBy.${tracing.disabledBy}`) }}
      </p>
      <template v-else>
        <UiAlert v-if="failure" variant="warning" :title="t('settings.monitoring.traces.failureTitle')">
          {{ failure }}
        </UiAlert>
        <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div v-if="tracing.endpoint" class="grid gap-0.5 sm:col-span-2">
            <dt class="text-muted-foreground">
              {{ t('settings.monitoring.traces.endpoint') }}
            </dt>
            <dd class="font-medium break-all text-foreground">
              {{ tracing.endpoint }}
            </dd>
          </div>
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ t('settings.monitoring.traces.service') }}
            </dt>
            <dd class="font-medium break-words text-foreground">
              {{ tracing.serviceName }}
            </dd>
          </div>
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ t('settings.monitoring.traces.kept') }}
            </dt>
            <dd class="font-medium text-foreground">
              {{ t('settings.monitoring.traces.keptValue', { ratio: percent(tracing.ratio ?? 0), delivery: percent(tracing.deliveryRatio ?? 0) }) }}
            </dd>
          </div>
          <template v-if="tracing.export">
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('settings.monitoring.traces.lastSent') }}
              </dt>
              <dd class="font-medium text-foreground">
                <NuxtTime v-if="tracing.export.lastSuccessAt" :datetime="tracing.export.lastSuccessAt" :locale="locale" date-style="long" time-style="medium" />
                <template v-else>
                  {{ t('settings.monitoring.traces.never') }}
                </template>
              </dd>
            </div>
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('settings.monitoring.traces.counts') }}
              </dt>
              <dd class="font-medium text-foreground">
                {{ t('settings.monitoring.traces.countsValue', { sent: number(tracing.export.sent), dropped: number(tracing.export.dropped) }) }}
              </dd>
            </div>
          </template>
        </dl>
        <p class="text-sm text-muted-foreground">
          {{ t('settings.monitoring.traces.hint', { slow: number(tracing.slowMs ?? 0) }) }}
        </p>
        <div>
          <UiButton variant="outline" size="sm" :loading="status === 'pending'" @click="refresh()">
            {{ t('settings.monitoring.refresh') }}
          </UiButton>
        </div>
      </template>
    </section>

    <section :aria-labelledby="ids.logs" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <h3 :id="ids.logs" class="flex items-center gap-2 text-lg font-semibold text-foreground">
        <FileText class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        {{ t('settings.monitoring.logs.title') }}
      </h3>
      <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        <div v-for="name in (['format', 'level', 'requests'] as const)" :key="name" class="grid content-start gap-0.5">
          <dt class="text-muted-foreground">
            {{ t(`settings.monitoring.logs.${name}.label`) }}
          </dt>
          <dd class="font-medium text-foreground">
            {{ t(`settings.monitoring.logs.${name}.${data.logs[name]}`) }}
          </dd>
        </div>
      </dl>
    </section>

    <section :aria-labelledby="ids.metrics" class="grid gap-2 rounded-xl border border-border bg-surface p-5">
      <div class="flex flex-wrap items-center gap-3">
        <h3 :id="ids.metrics" class="flex items-center gap-2 text-lg font-semibold text-foreground">
          <Gauge class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {{ t('settings.monitoring.metrics.title') }}
        </h3>
        <UiBadge :variant="data.metrics.enabled ? 'success' : 'neutral'">
          {{ t(data.metrics.enabled ? 'settings.monitoring.on' : 'settings.monitoring.off') }}
        </UiBadge>
      </div>
      <p class="text-sm text-muted-foreground">
        {{ t(data.metrics.enabled ? 'settings.monitoring.metrics.enabledText' : 'settings.monitoring.metrics.disabledText') }}
      </p>
    </section>
  </div>
</template>
