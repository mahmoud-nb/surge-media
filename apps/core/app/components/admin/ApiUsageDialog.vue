<script setup lang="ts">
import { API_USAGE_PERIODS, type ApiUsagePeriod } from '#shared/utils/analytics'

/**
 * Utilisation de l'API par une clé de projet ou un jeton personnel (architecture-analytics § 9.1, AN-2) : appels,
 * erreurs, durée des réponses, histogramme, routes les plus appelées et statuts. Les appels des jetons délégués émis
 * par l'identifiant sont compris. Chargé à l'ouverture et à chaque changement de période.
 */
const props = defineProps<{
  /** Identifiant affiché ; null ferme la boîte. */
  target: { id: string, name: string } | null
}>()
const emit = defineEmits<{ close: [] }>()

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const { number, periodLabels } = useStatsFormat()
const ids = { routes: useId(), statuses: useId(), latency: useId() }

const open = computed({
  get: () => props.target !== null,
  set: (value) => {
    if (!value) emit('close')
  },
})
const period = ref<ApiUsagePeriod>('7d')
const periodOptions = computed(() => API_USAGE_PERIODS.map(value => ({ value, label: t(`stats.periods.${value}`) })))

function usageRequest(credential: string, value: ApiUsagePeriod) {
  return $api('/api/admin/stats/api', { query: { credential, period: value } })
}
type Usage = Awaited<ReturnType<typeof usageRequest>>
const data = ref<Usage | null>(null)
const loading = ref(false)
const failed = ref(false)

async function load() {
  const target = props.target
  if (!target) return
  loading.value = true
  failed.value = false
  try {
    const result = await usageRequest(target.id, period.value)
    if (props.target?.id === target.id) data.value = result
  }
  catch {
    failed.value = true
  }
  finally {
    loading.value = false
  }
}

watch(() => props.target?.id, (id) => {
  data.value = null
  if (id) {
    period.value = '7d'
    load()
  }
}, { immediate: true })
watch(period, () => load())

const totals = computed(() => data.value?.totals)
const percent = (value: number, total: number) => new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 1 }).format(total ? value / total : 0)
const cards = computed(() => {
  const value = totals.value
  if (!value) return []
  return [
    { key: 'requests', label: t('apiUsage.cards.requests'), value: number(value.requests), detail: value.delegated ? t('apiUsage.cards.delegated', { count: number(value.delegated) }, value.delegated) : '' },
    { key: 'clientErrors', label: t('apiUsage.cards.clientErrors'), value: number(value.clientErrors), detail: percent(value.clientErrors, value.requests) },
    { key: 'serverErrors', label: t('apiUsage.cards.serverErrors'), value: number(value.serverErrors), detail: percent(value.serverErrors, value.requests) },
    { key: 'latency', label: t('apiUsage.cards.latency'), value: value.requests ? t('apiUsage.ms', { value: number(Math.round(value.durationMs / value.requests)) }) : '—', detail: t('apiUsage.cards.fast', { share: percent(value.under500, value.requests) }) },
  ]
})

const points = computed(() => {
  const value = data.value
  if (!value) return []
  return value.series.map((point) => {
    const labels = periodLabels(value.interval, point.key, point.start, value.timeZone)
    return { key: point.key, ...labels, value: point.requests, cells: { requests: number(point.requests), errors: number(point.errors) } }
  })
})
const peak = computed(() => points.value.reduce<(typeof points.value)[number] | null>((best, point) => (point.value > (best?.value ?? 0) ? point : best), null))
const chartSummary = computed(() => {
  const value = totals.value
  if (!value || !peak.value) return t('apiUsage.chart.empty')
  const when = t(`stats.chart.when.${data.value?.interval ?? 'day'}`, { date: peak.value.long })
  return t('apiUsage.chart.summary', { count: number(value.requests), peak: number(peak.value.value), when }, value.requests)
})
const chartColumns = computed(() => [
  { key: 'requests', label: t('apiUsage.cards.requests') },
  { key: 'errors', label: t('apiUsage.columns.errors') },
])
const barTitle = (point: { long: string, value: number }) => t('apiUsage.chart.bar', { date: point.long, count: number(point.value) }, point.value)

const latency = computed(() => {
  const value = totals.value
  if (!value) return []
  const slices = [
    { key: 'under100', count: value.under100 },
    { key: 'under500', count: value.under500 - value.under100 },
    { key: 'under2000', count: value.under2000 - value.under500 },
    { key: 'over2000', count: value.requests - value.under2000 },
  ]
  return slices.map(slice => ({ ...slice, label: t(`apiUsage.latency.${slice.key}`), value: number(slice.count), share: percent(slice.count, value.requests) }))
})

/** Route comptée (`GET /projects/{projectId}/media`) ; « * » : refus avant la route (authentification, débit). */
function routeLabel(route: string): string {
  const [method, path] = route.split(' ')
  return path === '*' ? t('apiUsage.routes.unrouted', { method }) : route
}
</script>

<template>
  <UiDialog v-model:open="open" wide :title="t('apiUsage.title', { name: target?.name ?? '' })" :description="t('apiUsage.description', { zone: data?.timeZone ?? 'UTC' })">
    <div class="grid gap-6">
      <UiFormField v-slot="field" :label="t('stats.periods.label')" class="max-w-56">
        <UiSelect v-bind="field" v-model="period" :options="periodOptions" />
      </UiFormField>

      <UiAlert v-if="failed" variant="error" live="assertive" :title="t('apiUsage.loadError')">
        <UiButton variant="outline" size="sm" class="mt-2" @click="load()">
          {{ t('common.retry') }}
        </UiButton>
      </UiAlert>

      <p v-else-if="!data" class="text-sm text-muted-foreground" role="status">
        {{ t('apiUsage.loading') }}
      </p>

      <div v-else class="grid gap-6" :aria-busy="loading || undefined">
        <dl class="grid gap-3 sm:grid-cols-2">
          <div v-for="card in cards" :key="card.key" class="grid gap-1 rounded-lg border border-border p-4">
            <dt class="text-sm text-muted-foreground">
              {{ card.label }}
            </dt>
            <dd class="text-2xl font-semibold text-foreground tabular-nums">
              {{ card.value }}
            </dd>
            <dd v-if="card.detail" class="text-xs text-muted-foreground">
              {{ card.detail }}
            </dd>
          </div>
        </dl>

        <AdminStatsBarChart
          :title="t('apiUsage.chart.title')"
          :summary="chartSummary"
          :period-label="t(`stats.chart.period.${data.interval}`)"
          :columns="chartColumns"
          :points="points"
          :bar-title="barTitle"
          :heading-level="3"
        />

        <section :aria-labelledby="ids.routes" class="grid gap-3">
          <h3 :id="ids.routes" class="text-base font-semibold text-foreground">
            {{ t('apiUsage.routes.title') }}
          </h3>
          <p v-if="data.routes.length === 0" class="text-sm text-muted-foreground">
            {{ t('apiUsage.chart.empty') }}
          </p>
          <div v-else class="overflow-x-auto rounded-lg border border-border" tabindex="0" role="region" :aria-label="t('apiUsage.routes.table')">
            <table class="w-full text-left text-sm">
              <thead class="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" class="px-3 py-2 font-medium">
                    {{ t('apiUsage.columns.route') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">
                    {{ t('apiUsage.cards.requests') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">
                    {{ t('apiUsage.columns.errors') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">
                    {{ t('apiUsage.columns.average') }}
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="row in data.routes" :key="row.route">
                  <th scope="row" class="px-3 py-2 font-normal">
                    <code class="font-mono text-xs break-words text-foreground">{{ routeLabel(row.route) }}</code>
                  </th>
                  <td class="px-3 py-2 text-right tabular-nums">
                    {{ number(row.requests) }}
                  </td>
                  <td class="px-3 py-2 text-right tabular-nums">
                    {{ number(row.errors) }}
                  </td>
                  <td class="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {{ row.requests ? t('apiUsage.ms', { value: number(Math.round(row.durationMs / row.requests)) }) : '—' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <div class="grid gap-6 sm:grid-cols-2">
          <section :aria-labelledby="ids.statuses" class="grid content-start gap-3">
            <h3 :id="ids.statuses" class="text-base font-semibold text-foreground">
              {{ t('apiUsage.statuses.title') }}
            </h3>
            <p v-if="data.statuses.length === 0" class="text-sm text-muted-foreground">
              {{ t('apiUsage.chart.empty') }}
            </p>
            <dl v-else class="grid gap-1 text-sm">
              <div v-for="row in data.statuses" :key="row.status" class="flex justify-between gap-4">
                <dt class="font-mono text-foreground">
                  {{ row.status }}
                </dt>
                <dd class="text-muted-foreground tabular-nums">
                  {{ number(row.requests) }}
                </dd>
              </div>
            </dl>
          </section>
          <section :aria-labelledby="ids.latency" class="grid content-start gap-3">
            <h3 :id="ids.latency" class="text-base font-semibold text-foreground">
              {{ t('apiUsage.latency.title') }}
            </h3>
            <dl class="grid gap-1 text-sm">
              <div v-for="row in latency" :key="row.key" class="flex justify-between gap-4">
                <dt class="text-foreground">
                  {{ row.label }}
                </dt>
                <dd class="text-muted-foreground tabular-nums">
                  {{ row.value }} ({{ row.share }})
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
    <template #actions>
      <UiButton variant="outline" @click="open = false">
        {{ t('apiUsage.close') }}
      </UiButton>
    </template>
  </UiDialog>
</template>
