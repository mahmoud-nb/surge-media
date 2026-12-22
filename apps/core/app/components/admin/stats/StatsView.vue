<script setup lang="ts">
/**
 * Statistiques de diffusion d'un espace (architecture-analytics § 9.1) : page « Statistiques » (sélecteur d'espace)
 * et onglet du projet (`project-id` imposé). Période (24 h à 12 mois), cartes, histogramme des requêtes, médias les
 * plus servis, répartitions (formats, fichiers servis, préréglages, sites d'affichage, pays, refus, robots, clients),
 * encart « Ce que mesurent ces chiffres » et export CSV. Vues et lectures (signal des composants, AN-3) dès qu'il en est reçu sur la
 * période. Données à une minute près, jours et mois dans le fuseau des statistiques.
 */
import { ArrowDownToLine, ChevronDown, Eye, FileAudio, FileQuestion, FileText, Film, Gauge, Image as ImageIcon, MonitorPlay, PlayCircle } from '@lucide/vue'
import {
  ANALYTICS_PERIODS,
  STATS_EXPORT_MAX_MEDIA,
  STATS_TOP_MEDIA_MAX,
  STATS_TOP_MEDIA_SHOWN,
  type AnalyticsDimension,
  type AnalyticsPeriod,
  type TopMediaSort,
} from '#shared/utils/analytics'
import { ENABLED_MEDIA_KINDS, type MediaKind } from '#shared/utils/media'

const props = defineProps<{
  /** Projet imposé (onglet du projet) ; sinon sélecteur d'espace. */
  projectId?: string
  headingLevel?: 2 | 3
}>()

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const { spaces } = useAnalyticsSpaces()
const { number, bytes, periodLabels, dimensionValue, watchTime } = useStatsFormat()
const demo = useDemoInfo()

const ids = { controls: useId(), media: useId(), mediaTable: useId(), mediaMore: useId(), breakdowns: useId(), explain: useId() }
const heading = computed(() => (props.headingLevel === 3 ? 'h3' : 'h2'))
const subheading = computed(() => (props.headingLevel === 3 ? 'h4' : 'h3'))

// ─── Espace et période (dans l'adresse : partage, retour arrière) ─────────────
const spaceOptions = computed(() => {
  const value = spaces.value
  if (!value) return []
  return [
    ...(value.all ? [{ value: 'all', label: t('stats.spaces.all') }] : []),
    ...(value.library ? [{ value: 'library', label: t('space.library') }] : []),
    ...value.projects.map(project => ({ value: project.id, label: project.archived ? t('stats.spaces.archived', { name: project.name }) : project.name })),
  ]
})
const space = computed<string>({
  get: () => {
    if (props.projectId) return props.projectId
    const requested = typeof route.query.space === 'string' ? route.query.space : ''
    const options = spaceOptions.value
    return options.some(option => option.value === requested) ? requested : (options[0]?.value ?? 'all')
  },
  set: value => void router.replace({ query: { ...route.query, space: value } }),
})
const spaceLabel = computed(() => spaceOptions.value.find(option => option.value === space.value)?.label ?? '')
const period = computed<AnalyticsPeriod>({
  get: () => {
    const requested = route.query.period
    return (ANALYTICS_PERIODS as readonly unknown[]).includes(requested) ? requested as AnalyticsPeriod : '30d'
  },
  set: value => void router.replace({ query: { ...route.query, period: value } }),
})
const periodOptions = computed(() => ANALYTICS_PERIODS.map(value => ({ value, label: t(`stats.periods.${value}`) })))
const mediaSort = ref<TopMediaSort>('requests')
const sortOptions = computed(() => [
  { value: 'requests' as const, label: t('stats.media.sort.requests') },
  { value: 'bytes' as const, label: t('stats.media.sort.bytes') },
  ...(signal.value
    ? [{ value: 'views' as const, label: t('stats.media.sort.views') }, { value: 'plays' as const, label: t('stats.media.sort.plays') }]
    : []),
])
/** Genre des médias du classement (et de l'export des médias) ; vide = tous. */
const mediaKind = ref<MediaKind | ''>('')
const kindOptions = computed(() => [
  { value: '' as const, label: t('media.filters.allKinds') },
  ...ENABLED_MEDIA_KINDS.map(kind => ({ value: kind, label: t(`media.kinds.${kind}`) })),
])

const query = computed(() => ({ space: space.value, period: period.value }))
const { data, error, refresh, status } = useApiFetch('/api/admin/stats', { query })
const { data: top } = useApiFetch('/api/admin/stats/media', { query: computed(() => ({ ...query.value, sort: mediaSort.value, kind: mediaKind.value || undefined })) })

// ─── Médias affichés : les premiers, puis tous ceux reçus (50 au plus) ───────
const showAllMedia = ref(false)
const topItems = computed(() => top.value?.items ?? [])
const hiddenMediaCount = computed(() => Math.max(0, topItems.value.length - STATS_TOP_MEDIA_SHOWN))
const shownMedia = computed(() => (showAllMedia.value ? topItems.value : topItems.value.slice(0, STATS_TOP_MEDIA_SHOWN)))
async function toggleAllMedia() {
  showAllMedia.value = !showAllMedia.value
  if (showAllMedia.value) return
  // Liste raccourcie : le bouton, qui garde le focus, est remonté au-dessus de l'écran.
  await nextTick()
  document.getElementById(ids.mediaMore)?.scrollIntoView({ block: 'center' })
}

const BREAKDOWNS: readonly AnalyticsDimension[] = ['format', 'target', 'preset', 'referrer', 'country', 'error', 'robot', 'client']
const breakdowns = BREAKDOWNS.map(dimension => ({
  dimension,
  fetch: useApiFetch(`/api/admin/stats/breakdown/${dimension}`, { query, key: computed(() => `stats-breakdown:${dimension}:${query.value.space}:${query.value.period}`) }),
}))
/** Pays : seulement si l'installation en compte (base GeoIP locale). */
const shownBreakdowns = computed(() => breakdowns.filter(item => item.dimension !== 'country' || Boolean(item.fetch.data.value?.values.length)))

// ─── Cartes et histogramme ───────────────────────────────────────────────────
const totals = computed(() => data.value?.totals)
/** Signal des composants reçu sur la période : cartes, tri et colonnes des vues et lectures. */
const signal = computed(() => Boolean(totals.value && (totals.value.views || totals.value.plays)))
watch(signal, (value) => {
  if (!value && (mediaSort.value === 'views' || mediaSort.value === 'plays')) mediaSort.value = 'requests'
})
const cards = computed(() => {
  const value = totals.value
  if (!value) return []
  return [
    { key: 'requests', icon: Gauge, label: t('stats.cards.requests'), value: number(value.requests), detail: t('stats.cards.notModified', { count: number(value.notModified) }, value.notModified) },
    { key: 'bytes', icon: ArrowDownToLine, label: t('stats.cards.bytes'), value: bytes(value.bytes), detail: t('stats.cards.bytesDetail') },
    { key: 'saved', icon: ImageIcon, label: t('stats.cards.saved'), value: bytes(value.savedBytes), detail: t('stats.cards.savedDetail') },
    { key: 'streams', icon: PlayCircle, label: t('stats.cards.streams'), value: number(value.streamStarts), detail: t('stats.cards.streamsDetail') },
    ...(signal.value
      ? [
          { key: 'views', icon: Eye, label: t('stats.cards.views'), value: number(value.views), detail: t('stats.cards.viewsDetail') },
          {
            key: 'plays',
            icon: MonitorPlay,
            label: t('stats.cards.plays'),
            value: number(value.plays),
            detail: t('stats.cards.playsDetail', { completions: number(value.completions), time: watchTime(value.watchSeconds) }, value.completions),
          },
        ]
      : []),
  ]
})
const secondary = computed(() => {
  const value = totals.value
  if (!value) return []
  return [
    { key: 'bots', label: t('stats.secondary.bots'), value: number(value.bots) },
    { key: 'denied', label: t('stats.secondary.denied'), value: number(value.denied) },
    { key: 'trashed', label: t('stats.secondary.trashed'), value: number(value.trashed) },
    { key: 'oldVersion', label: t('stats.secondary.oldVersion'), value: number(value.oldVersion) },
    { key: 'generations', label: t('stats.secondary.generations'), value: number(value.generations) },
  ]
})

const points = computed(() => {
  const value = data.value
  if (!value) return []
  return value.series.map((point) => {
    const labels = periodLabels(value.interval, point.key, point.start, value.timeZone)
    return { key: point.key, ...labels, value: point.requests, cells: { requests: number(point.requests), notModified: number(point.notModified), bytes: bytes(point.bytes) } }
  })
})
const peak = computed(() => points.value.reduce<(typeof points.value)[number] | null>((best, point) => (point.value > (best?.value ?? 0) ? point : best), null))
const chartSummary = computed(() => {
  const value = totals.value
  if (!value || !peak.value) return t('stats.chart.empty')
  const when = t(`stats.chart.when.${data.value?.interval ?? 'day'}`, { date: peak.value.long })
  return t('stats.chart.summary', { count: number(value.requests), peak: number(peak.value.value), when }, value.requests)
})
const chartColumns = computed(() => [
  { key: 'requests', label: t('stats.cards.requests') },
  { key: 'notModified', label: t('stats.chart.notModified') },
  { key: 'bytes', label: t('stats.cards.bytes') },
])
const periodLabel = computed(() => t(`stats.chart.period.${data.value?.interval ?? 'day'}`))
const barTitle = (point: { long: string, value: number }) => t('stats.chart.bar', { date: point.long, count: number(point.value) }, point.value)

/** Démo : historique simulé à chaque remise à zéro (surge-media demo snapshot --with-stats). */
const simulatedUntil = computed(() => {
  const until = demo.value?.statsUntil
  return until ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeStyle: 'short', timeZone: data.value?.timeZone ?? 'UTC' }).format(new Date(until)) : null
})

const freshness = computed(() => t('stats.freshness', { zone: data.value?.timeZone ?? spaces.value?.timeZone ?? 'UTC' }))

function kindIcon(kind: string) {
  if (kind === 'VIDEO') return Film
  if (kind === 'AUDIO') return FileAudio
  if (kind === 'DOCUMENT') return FileText
  return kind === 'IMAGE' ? ImageIcon : FileQuestion
}

/** Part d'une valeur dans le total de la répartition (barre décorative). */
function share(value: number, total: number): string {
  return `${total > 0 ? Math.max(1, Math.round((value / total) * 100)) : 0}%`
}
</script>

<template>
  <div class="grid gap-6">
    <div :id="ids.controls" class="flex flex-wrap items-end gap-4">
      <UiFormField v-if="!projectId && spaceOptions.length > 1" v-slot="field" :label="t('stats.spaces.label')" class="min-w-56">
        <UiSelect v-bind="field" v-model="space" :options="spaceOptions" />
      </UiFormField>
      <UiFormField v-slot="field" :label="t('stats.periods.label')" class="min-w-44">
        <UiSelect v-bind="field" v-model="period" :options="periodOptions" />
      </UiFormField>
      <p class="pb-2 text-sm text-muted-foreground">
        {{ freshness }}
      </p>
      <AdminStatsExport v-if="data" class="sm:ml-auto" :space="space" :space-label="spaceLabel" :period="period" :sort="mediaSort" :kind="mediaKind || undefined" />
    </div>

    <UiAlert v-if="simulatedUntil" variant="info">
      {{ t('stats.simulated', { date: simulatedUntil }) }}
    </UiAlert>

    <UiAlert v-if="error" variant="error" live="assertive" :title="t('stats.loadError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>

    <template v-else-if="data">
      <ul class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" :aria-busy="status === 'pending' || undefined">
        <AdminDashboardStatCard v-for="card in cards" :key="card.key" :label="card.label" :value="card.value" :detail="card.detail" :icon="card.icon" />
      </ul>
      <dl class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div v-for="item in secondary" :key="item.key" class="flex gap-1.5">
          <dt class="text-muted-foreground">
            {{ item.label }}
          </dt>
          <dd class="font-medium text-foreground tabular-nums">
            {{ item.value }}
          </dd>
        </div>
      </dl>

      <AdminStatsBarChart
        :title="t('stats.chart.title')"
        :summary="chartSummary"
        :period-label="periodLabel"
        :columns="chartColumns"
        :points="points"
        :bar-title="barTitle"
        :heading-level="headingLevel"
      />

      <p v-if="period === '24h'" class="text-sm text-muted-foreground">
        {{ t('stats.dayDetail') }}
      </p>

      <!-- Médias les plus servis -->
      <section :aria-labelledby="ids.media" class="grid gap-4 rounded-xl border border-border bg-surface p-6 shadow-xs">
        <div class="flex flex-wrap items-end justify-between gap-4">
          <div class="grid gap-1">
            <component :is="heading" :id="ids.media" class="text-lg font-semibold text-foreground">
              {{ t('stats.media.title') }}
            </component>
            <p class="text-sm text-muted-foreground">
              {{ t('stats.media.limit', { max: number(STATS_TOP_MEDIA_MAX), exported: number(STATS_EXPORT_MAX_MEDIA) }) }}
            </p>
          </div>
          <div class="flex flex-wrap items-end gap-4">
            <UiFormField v-slot="field" :label="t('media.filters.kind')" class="min-w-36">
              <UiSelect v-bind="field" v-model="mediaKind" :options="kindOptions" />
            </UiFormField>
            <UiFormField v-slot="field" :label="t('stats.media.sort.label')" class="min-w-44">
              <UiSelect v-bind="field" v-model="mediaSort" :options="sortOptions" />
            </UiFormField>
          </div>
        </div>
        <p v-if="!topItems.length" class="text-sm text-muted-foreground">
          {{ mediaKind ? t('stats.media.emptyKind') : t('stats.media.empty') }}
        </p>
        <div v-else :id="ids.mediaTable" class="overflow-x-auto rounded-lg border border-border" tabindex="0" role="region" :aria-label="t('stats.media.table')">
          <table class="w-full text-left text-sm">
            <thead class="bg-muted/50 text-muted-foreground">
              <tr>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('stats.media.columns.media') }}
                </th>
                <th scope="col" class="px-3 py-2 text-right font-medium">
                  {{ t('stats.cards.requests') }}
                </th>
                <th scope="col" class="px-3 py-2 text-right font-medium">
                  {{ t('stats.chart.notModified') }}
                </th>
                <th scope="col" class="px-3 py-2 text-right font-medium">
                  {{ t('stats.cards.bytes') }}
                </th>
                <template v-if="signal">
                  <th scope="col" class="px-3 py-2 text-right font-medium">
                    {{ t('stats.cards.views') }}
                  </th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">
                    {{ t('stats.cards.plays') }}
                  </th>
                </template>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="item in shownMedia" :key="item.mediaId">
                <th scope="row" class="px-3 py-2 font-normal">
                  <div v-if="item.media" class="flex min-w-40 items-center gap-3">
                    <span class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                      <img v-if="item.media.previewUrl" :src="item.media.previewUrl" alt="" loading="lazy" class="size-full object-cover">
                      <component :is="kindIcon(item.media.kind)" v-else class="size-5 text-muted-foreground" aria-hidden="true" />
                    </span>
                    <span class="grid min-w-0">
                      <NuxtLink :to="`/admin/media/${item.media.id}`" class="truncate font-medium text-foreground underline-offset-4 hover:underline">
                        {{ item.media.title || item.media.originalName }}
                      </NuxtLink>
                      <span v-if="item.media.deletedAt" class="text-xs text-muted-foreground">{{ t('stats.media.inTrash') }}</span>
                    </span>
                  </div>
                  <span v-else class="text-muted-foreground">{{ t('stats.media.unavailable') }}</span>
                </th>
                <td class="px-3 py-2 text-right text-foreground tabular-nums">
                  {{ number(item.counters.requests) }}
                </td>
                <td class="px-3 py-2 text-right text-foreground tabular-nums">
                  {{ number(item.counters.notModified) }}
                </td>
                <td class="px-3 py-2 text-right text-foreground tabular-nums">
                  {{ bytes(item.counters.bytes) }}
                </td>
                <template v-if="signal">
                  <td class="px-3 py-2 text-right text-foreground tabular-nums">
                    {{ number(item.counters.views) }}
                  </td>
                  <td class="px-3 py-2 text-right text-foreground tabular-nums">
                    {{ number(item.counters.plays) }}
                  </td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p role="status" class="text-sm text-muted-foreground">
            <template v-if="topItems.length">
              {{ t('stats.media.shown', { shown: number(shownMedia.length), total: number(topItems.length) }, topItems.length) }}
            </template>
          </p>
          <UiButton
            v-if="hiddenMediaCount > 0"
            :id="ids.mediaMore"
            variant="ghost"
            size="sm"
            :aria-expanded="showAllMedia"
            :aria-controls="ids.mediaTable"
            @click="toggleAllMedia"
          >
            <ChevronDown :class="cn('transition-transform', showAllMedia && 'rotate-180')" aria-hidden="true" />
            {{ showAllMedia ? t('stats.media.showLess') : t('stats.media.showMore', { count: number(hiddenMediaCount) }, hiddenMediaCount) }}
          </UiButton>
        </div>
      </section>

      <!-- Répartitions -->
      <section :aria-labelledby="ids.breakdowns" class="grid gap-4">
        <component :is="heading" :id="ids.breakdowns" class="text-lg font-semibold text-foreground">
          {{ t('stats.breakdowns.title') }}
        </component>
        <div class="grid gap-4 lg:grid-cols-2">
          <section v-for="item in shownBreakdowns" :key="item.dimension" class="grid content-start gap-3 rounded-xl border border-border bg-surface p-5 shadow-xs" :aria-label="t(`stats.breakdowns.${item.dimension}.title`)">
            <component :is="subheading" class="font-semibold text-foreground">
              {{ t(`stats.breakdowns.${item.dimension}.title`) }}
            </component>
            <p class="text-sm text-muted-foreground">
              {{ t(`stats.breakdowns.${item.dimension}.description`) }}
            </p>
            <p v-if="!item.fetch.data.value?.values.length" class="text-sm text-muted-foreground">
              {{ t('stats.breakdowns.empty') }}
            </p>
            <table v-else class="w-full table-fixed text-left text-sm">
              <caption class="sr-only">
                {{ t(`stats.breakdowns.${item.dimension}.title`) }}
              </caption>
              <thead class="text-muted-foreground">
                <tr>
                  <th scope="col" class="py-1.5 pr-3 font-medium">
                    {{ t('stats.breakdowns.value') }}
                  </th>
                  <th scope="col" class="w-24 py-1.5 pl-3 text-right font-medium">
                    {{ t('stats.breakdowns.requests') }}
                  </th>
                  <th v-if="item.dimension === 'format' || item.dimension === 'target'" scope="col" class="w-24 py-1.5 pl-3 text-right font-medium">
                    {{ t('stats.breakdowns.bytes') }}
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="row in item.fetch.data.value.values" :key="row.value">
                  <th scope="row" class="py-1.5 pr-3 font-normal text-foreground">
                    <span class="block truncate">{{ dimensionValue(item.dimension, row.value) }}</span>
                    <span class="mt-1 block h-1 rounded-full bg-muted" aria-hidden="true">
                      <span class="block h-1 rounded-full bg-primary" :style="{ width: share(row.requests || row.bytes, row.requests ? item.fetch.data.value.total.requests : item.fetch.data.value.total.bytes) }" />
                    </span>
                  </th>
                  <td class="py-1.5 pl-3 text-right align-top whitespace-nowrap text-foreground tabular-nums">
                    {{ number(row.requests) }}
                  </td>
                  <td v-if="item.dimension === 'format' || item.dimension === 'target'" class="py-1.5 pl-3 text-right align-top whitespace-nowrap text-foreground tabular-nums">
                    {{ bytes(row.bytes) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
      </section>

      <!-- Ce que mesurent ces chiffres -->
      <details class="rounded-xl border border-border bg-surface p-5 text-sm shadow-xs">
        <summary :id="ids.explain" class="cursor-pointer font-medium text-primary">
          {{ t('stats.explain.title') }}
        </summary>
        <ul class="mt-3 grid list-disc gap-2 pl-5 text-muted-foreground">
          <li v-for="index in 7" :key="index">
            {{ t(`stats.explain.items.${index}`) }}
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>
