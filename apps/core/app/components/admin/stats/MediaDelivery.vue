<script setup lang="ts">
/**
 * Bloc « Diffusion » de la fiche d'un média (architecture-analytics § 9.1) : 30 derniers jours (requêtes par jour,
 * totaux), dernière diffusion à l'heure près ; vues, et pour une vidéo ou un son lectures, temps lu et progression
 * (quartiles), quand le signal des composants en a reçu (AN-3). Masqué quand les statistiques sont coupées. Chargé sans
 * bloquer la fiche (lazy) : les statistiques ne sont pas indispensables pour la lire.
 */
const props = defineProps<{
  mediaId: string
  kind: string
  /** Espace du média : lien vers ses statistiques. */
  projectId: string | null
}>()

const { t, locale } = useI18n()
const { spaces } = useAnalyticsSpaces()
const { number, bytes, periodLabels, watchTime } = useStatsFormat()

const enabled = computed(() => Boolean(spaces.value?.enabled))
const { data } = useApiFetch(() => `/api/admin/media/${props.mediaId}/stats`, { lazy: true, server: false })

const points = computed(() => {
  const value = data.value
  if (!value) return []
  return value.series.map(point => ({
    key: point.key,
    ...periodLabels('day', point.key, null, value.timeZone),
    value: point.requests,
    cells: { requests: number(point.requests), notModified: number(point.notModified), bytes: bytes(point.bytes) },
  }))
})
const peak = computed(() => points.value.reduce<(typeof points.value)[number] | null>((best, point) => (point.value > (best?.value ?? 0) ? point : best), null))
const summary = computed(() => {
  const value = data.value
  if (!value || !peak.value) return t('stats.mediaBlock.empty')
  return t('stats.mediaBlock.summary', { count: number(value.totals.requests), peak: number(peak.value.value), date: peak.value.long }, value.totals.requests)
})
const columns = computed(() => [
  { key: 'requests', label: t('stats.cards.requests') },
  { key: 'notModified', label: t('stats.chart.notModified') },
  { key: 'bytes', label: t('stats.cards.bytes') },
])
const barTitle = (point: { long: string, value: number }) => t('stats.chart.bar', { date: point.long, count: number(point.value) }, point.value)

const lastServed = computed(() => {
  const value = data.value?.lastServedAt
  if (!value) return t('stats.mediaBlock.never')
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(value))
})
const timed = computed(() => props.kind === 'VIDEO' || props.kind === 'AUDIO')
const derived = computed(() => props.kind === 'IMAGE' || props.kind === 'VIDEO')
/** Signal des composants reçu ces 30 jours. */
const signal = computed(() => Boolean(data.value && (data.value.totals.views || data.value.totals.plays)))
const facts = computed(() => {
  const totals = data.value?.totals
  if (!totals) return []
  return [
    { key: 'requests', label: t('stats.cards.requests'), value: number(totals.requests) },
    { key: 'notModified', label: t('stats.chart.notModified'), value: number(totals.notModified) },
    { key: 'bytes', label: t('stats.cards.bytes'), value: bytes(totals.bytes) },
    ...(derived.value ? [{ key: 'saved', label: t('stats.cards.saved'), value: bytes(totals.savedBytes) }] : []),
    ...(timed.value ? [{ key: 'streams', label: t('stats.cards.streams'), value: number(totals.streamStarts) }] : []),
    { key: 'denied', label: t('stats.secondary.denied'), value: number(totals.denied) },
    ...(signal.value ? [{ key: 'views', label: t('stats.cards.views'), value: number(totals.views) }] : []),
    ...(signal.value && timed.value
      ? [
          { key: 'plays', label: t('stats.cards.plays'), value: number(totals.plays) },
          { key: 'watch', label: t(props.kind === 'AUDIO' ? 'stats.mediaBlock.listened' : 'stats.mediaBlock.watched'), value: watchTime(totals.watchSeconds) },
          { key: 'errors', label: t('stats.mediaBlock.playbackErrors'), value: number(totals.playbackErrors) },
        ]
      : []),
    { key: 'last', label: t('stats.mediaBlock.lastServed'), value: lastServed.value },
  ]
})
/** Progression des lectures : part des lectures arrivées à 25, 50, 75 % de la durée, puis terminées. */
const progress = computed(() => {
  const totals = data.value?.totals
  if (!totals || !timed.value || !totals.plays) return []
  return ([['q25', totals.q25], ['q50', totals.q50], ['q75', totals.q75], ['complete', totals.completions]] as const).map(([key, count]) => ({
    key,
    label: t(`stats.mediaBlock.progress.${key}`),
    value: t('stats.mediaBlock.progress.value', { count: number(count), share: new Intl.NumberFormat(locale.value, { style: 'percent' }).format(Math.min(1, count / totals.plays)) }, count),
  }))
})
const spaceLink = computed(() => (props.projectId ? `/admin/projects/${props.projectId}/stats` : '/admin/stats?space=library'))
</script>

<template>
  <AdminStatsBarChart
    v-if="enabled && data"
    :title="t('stats.mediaBlock.title')"
    :summary="summary"
    :period-label="t('stats.chart.period.day')"
    :columns="columns"
    :points="points"
    :bar-title="barTitle"
  >
    <dl class="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
      <div v-for="fact in facts" :key="fact.key" class="grid gap-0.5" :class="fact.key === 'last' && 'col-span-2'">
        <dt class="text-muted-foreground">
          {{ fact.label }}
        </dt>
        <dd class="font-medium text-foreground tabular-nums">
          {{ fact.value }}
        </dd>
      </div>
    </dl>
    <div v-if="progress.length" class="mt-4 grid gap-2 border-t border-border pt-3 text-sm">
      <p class="font-medium text-foreground">
        {{ t('stats.mediaBlock.progress.title') }}
      </p>
      <dl class="grid grid-cols-2 gap-x-6 gap-y-2">
        <div v-for="step in progress" :key="step.key" class="grid gap-0.5">
          <dt class="text-muted-foreground">
            {{ step.label }}
          </dt>
          <dd class="font-medium text-foreground tabular-nums">
            {{ step.value }}
          </dd>
        </div>
      </dl>
    </div>
    <p class="mt-3 text-sm">
      <NuxtLink :to="spaceLink" class="font-medium text-primary underline-offset-4 hover:underline">
        {{ t('stats.mediaBlock.spaceLink') }}
      </NuxtLink>
    </p>
  </AdminStatsBarChart>
</template>
