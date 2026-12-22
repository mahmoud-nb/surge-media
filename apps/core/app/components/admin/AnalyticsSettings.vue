<script setup lang="ts">
/**
 * Réglages › Statistiques (.claude/architecture-analytics.md § 6.6) : variables en lecture seule (activation,
 * rétention, fuseau, base GeoIP), sites d'affichage et signal des composants (réglages de l'administration), volume conservé et effacement des
 * statistiques en mode sudo (toutes, ou avant un jour). En mode démo : lecture seule.
 */
import { dayIso, monthIso } from '#shared/utils/analytics'

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const reauth = useReauth()
const demo = useDemoInfo()
const { errorFallback } = useDemoErrors()

interface AnalyticsStatusView {
  enabled: boolean
  retentionDays: number
  timeZone: string
  geoip: { state: 'off' | 'ready' | 'missing' | 'invalid', type: string | null, builtAt: number | null }
  preferences: { referrers: boolean, componentSignal: boolean }
  rows: { spaceUsage: number, mediaUsage: number, usageBreakdown: number, apiUsage: number }
  oldestMonth: number | null
  oldestDay: number | null
  lastFlushAt: number | null
}

const { data, refresh, error } = await useApiFetch<AnalyticsStatusView>('/api/admin/settings/analytics')
const referrers = ref(data.value?.preferences.referrers ?? true)
const componentSignal = ref(data.value?.preferences.componentSignal ?? true)
watch(() => data.value?.preferences, (value) => {
  if (!value) return
  referrers.value = value.referrers
  componentSignal.value = value.componentSignal
})

const status = ref<{ variant: 'success' | 'error', message: string } | null>(null)
const saving = ref(false)
const changed = computed(() => Boolean(data.value)
  && (referrers.value !== data.value!.preferences.referrers || componentSignal.value !== data.value!.preferences.componentSignal))

const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const rows = computed(() => data.value ? data.value.rows.spaceUsage + data.value.rows.mediaUsage + data.value.rows.usageBreakdown + data.value.rows.apiUsage : 0)
const oldest = computed(() => {
  const value = data.value
  if (!value) return null
  if (value.oldestMonth) return formatMonth(value.oldestMonth)
  return value.oldestDay ? formatDay(value.oldestDay) : null
})

const geoip = computed(() => {
  const value = data.value?.geoip
  if (!value) return ''
  if (value.state !== 'ready') return t(`settings.analytics.geoip.${value.state}`)
  const date = value.builtAt ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(value.builtAt)) : '—'
  return t('settings.analytics.geoip.ready', { type: value.type ?? '—', date })
})

function formatDay(day: number): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${dayIso(day)}T00:00:00Z`))
}
function formatMonth(month: number): string {
  return new Intl.DateTimeFormat(locale.value, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${monthIso(month)}-01T00:00:00Z`))
}

async function save() {
  status.value = null
  saving.value = true
  try {
    await $api('/api/admin/settings/analytics', { method: 'PUT', body: { referrers: referrers.value, componentSignal: componentSignal.value } })
    status.value = { variant: 'success', message: t('settings.analytics.saved') }
    await refresh()
  }
  catch (caught) {
    status.value = { variant: 'error', message: errorFallback(caught) }
  }
  finally {
    saving.value = false
  }
}

// ─── Effacement ──────────────────────────────────────────────────────────────

const purgeOpen = ref(false)
const purgeScope = ref<'before' | 'all'>('before')
const purgeBefore = ref('')
const purgeError = ref<string | null>(null)
const purging = ref(false)
const purgeOptions = computed(() => [
  { value: 'before', label: t('settings.analytics.purge.before.label'), description: t('settings.analytics.purge.before.description') },
  { value: 'all', label: t('settings.analytics.purge.all.label'), description: t('settings.analytics.purge.all.description') },
])

watch(purgeScope, () => {
  purgeError.value = null
})

function openPurge() {
  purgeError.value = null
  status.value = null
  purgeOpen.value = true
}

async function purge() {
  purgeError.value = null
  if (purgeScope.value === 'before' && !/^\d{4}-\d{2}-\d{2}$/.test(purgeBefore.value)) {
    purgeError.value = t('validation.date')
    return
  }
  purging.value = true
  try {
    const query = purgeScope.value === 'all' ? { all: 'true' } : { before: purgeBefore.value }
    const result = await reauth.run(() => $api<{ deleted: number }>('/api/admin/stats', { method: 'DELETE', query }))
    purgeOpen.value = false
    status.value = { variant: 'success', message: t('settings.analytics.purge.done', { count: number(result.deleted) }, result.deleted) }
    await refresh()
  }
  catch (caught) {
    if (!isReauthCancelled(caught)) purgeError.value = errorFallback(caught)
  }
  finally {
    purging.value = false
  }
}
</script>

<template>
  <UiAlert v-if="error" variant="error" live="assertive" :title="t('settings.analytics.loadError')">
    <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
      {{ t('common.retry') }}
    </UiButton>
  </UiAlert>
  <div v-else-if="data" class="grid max-w-3xl gap-4 rounded-xl border border-border bg-surface p-5">
    <UiAlert v-if="!data.enabled" variant="info" :title="t('settings.analytics.disabledTitle')">
      {{ t('settings.analytics.disabledText') }}
    </UiAlert>

    <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div class="grid gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.analytics.retention') }}
        </dt>
        <dd class="font-medium text-foreground">
          {{ t('settings.analytics.retentionValue', { days: number(data.retentionDays) }, data.retentionDays) }}
        </dd>
      </div>
      <div class="grid gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.analytics.timeZone') }}
        </dt>
        <dd class="font-medium text-foreground">
          {{ data.timeZone }}
        </dd>
      </div>
      <div class="grid gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.analytics.stored') }}
        </dt>
        <dd class="font-medium text-foreground">
          {{ t('settings.analytics.storedValue', { count: number(rows) }, rows) }}
        </dd>
      </div>
      <div class="grid gap-0.5">
        <dt class="text-muted-foreground">
          {{ t('settings.analytics.oldest') }}
        </dt>
        <dd class="font-medium text-foreground">
          {{ oldest ?? t('settings.analytics.none') }}
        </dd>
      </div>
      <div v-if="data.enabled" class="grid gap-0.5 sm:col-span-2">
        <dt class="text-muted-foreground">
          {{ t('settings.analytics.geoip.label') }}
        </dt>
        <dd class="font-medium text-foreground">
          {{ geoip }}
        </dd>
      </div>
    </dl>
    <p class="text-sm text-muted-foreground">
      {{ t('settings.analytics.variablesHint') }}
    </p>

    <div class="grid gap-4 border-t border-border pt-4">
      <UiSwitch
        v-model="referrers"
        :label="t('settings.analytics.referrers.label')"
        :description="t('settings.analytics.referrers.description')"
        :disabled="Boolean(demo) || !data.enabled"
      />
      <UiSwitch
        v-model="componentSignal"
        :label="t('settings.analytics.componentSignal.label')"
        :description="t('settings.analytics.componentSignal.description')"
        :disabled="Boolean(demo) || !data.enabled"
      />
      <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'">
        {{ status.message }}
      </UiAlert>
      <UiAlert v-if="demo" variant="info">
        {{ t('demo.readOnly') }}
      </UiAlert>
      <div v-else class="flex flex-wrap gap-3">
        <UiButton v-if="data.enabled" :disabled="!changed" :loading="saving" @click="save">
          {{ t('common.save') }}
        </UiButton>
        <UiButton variant="outline" :disabled="rows === 0" @click="openPurge">
          {{ t('settings.analytics.purge.open') }}
        </UiButton>
      </div>
    </div>

    <UiDialog v-model:open="purgeOpen" :title="t('settings.analytics.purge.title')" :description="t('settings.analytics.purge.description')">
      <div class="grid gap-4">
        <UiRadioCards v-model="purgeScope" :legend="t('settings.analytics.purge.legend')" :options="purgeOptions" />
        <UiFormField v-if="purgeScope === 'before'" v-slot="field" :label="t('settings.analytics.purge.dateLabel')" :hint="t('settings.analytics.purge.dateHint')" :error="purgeError ?? undefined" required>
          <UiInput v-bind="field" v-model="purgeBefore" type="date" :invalid="field.invalid" />
        </UiFormField>
        <UiAlert v-else-if="purgeError" variant="error" live="assertive">
          {{ purgeError }}
        </UiAlert>
      </div>
      <template #actions>
        <UiButton variant="outline" autofocus @click="purgeOpen = false">
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton variant="destructive" :loading="purging" @click="purge">
          {{ t('settings.analytics.purge.confirm') }}
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>
