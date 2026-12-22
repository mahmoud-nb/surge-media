<script setup lang="ts">
/**
 * Export CSV des statistiques affichées (architecture-analytics § 9.2, AN-4) : contenu au choix, puis téléchargement par
 * un lien ordinaire (session du compte). Espace, période, classement et type de médias sont ceux de la page.
 */
import { Download } from '@lucide/vue'
import { STATS_EXPORT_MAX_MEDIA, STATS_EXPORTS, type AnalyticsPeriod, type StatsExport, type TopMediaSort } from '#shared/utils/analytics'
import type { MediaKind } from '#shared/utils/media'

const props = defineProps<{
  space: string
  /** Nom de l'espace affiché. */
  spaceLabel: string
  period: AnalyticsPeriod
  sort: TopMediaSort
  /** Genre des médias du classement affiché ; absent = tous. */
  kind?: MediaKind
}>()

const { t, locale } = useI18n()
const { number } = useStatsFormat()
const open = ref(false)
const content = ref<StatsExport>('series')
const options = computed(() => STATS_EXPORTS.map(value => ({
  value,
  label: t(`stats.export.${value}.label`),
  description: t(`stats.export.${value}.description`, { max: number(STATS_EXPORT_MAX_MEDIA) }),
})))
const href = computed(() => `/api/admin/stats/export.csv?${new URLSearchParams({ space: props.space, period: props.period, content: content.value, sort: props.sort, ...(props.kind ? { kind: props.kind } : {}), lang: locale.value })}`)
</script>

<template>
  <div>
    <UiButton variant="outline" @click="open = true">
      <Download aria-hidden="true" />
      {{ t('stats.export.open') }}
    </UiButton>
    <UiDialog v-model:open="open" :title="t('stats.export.title')" :description="t('stats.export.description', { space: spaceLabel, period: t(`stats.periods.${period}`) })" wide>
      <div class="grid gap-3">
        <UiRadioCards v-model="content" :legend="t('stats.export.legend')" :options="options" />
        <p class="text-sm text-muted-foreground">
          {{ t('stats.export.hint') }}
        </p>
      </div>
      <template #actions>
        <UiButton variant="outline" @click="open = false">
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton :to="href" external download @click="open = false">
          <Download aria-hidden="true" />
          {{ t('stats.export.download') }}
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>
