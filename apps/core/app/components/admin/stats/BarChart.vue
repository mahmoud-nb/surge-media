<script setup lang="ts">
/**
 * Histogramme des statistiques (patron d'UploadsChart) : barres SVG décoratives résumées par la légende, valeurs
 * exactes dans un tableau repliable. Les libellés sont déjà formatés par le parent (fuseau des statistiques). Le
 * contenu par défaut s'affiche entre le titre et le graphique (totaux du bloc « Diffusion » d'un média).
 */
const props = defineProps<{
  title: string
  summary: string
  /** Libellés du tableau : colonne des périodes, colonnes des valeurs. */
  periodLabel: string
  columns: { key: string, label: string }[]
  points: { key: number, short: string, long: string, value: number, cells: Record<string, string> }[]
  /** Infobulle d'une barre (période, valeur). */
  barTitle: (point: { long: string, value: number }) => string
  headingLevel?: 2 | 3
}>()

const { t, locale } = useI18n()
const titleId = useId()
const captionId = useId()

const max = computed(() => Math.max(1, ...props.points.map(point => point.value)))
const maxLabel = computed(() => new Intl.NumberFormat(locale.value, { notation: 'compact' }).format(max.value))

const WIDTH = 20
const GAP = 4
const HEIGHT = 120
const bars = computed(() => props.points.map((point, index) => {
  const height = point.value ? Math.max(3, (point.value / max.value) * HEIGHT) : 0
  return { ...point, x: index * WIDTH + GAP / 2, y: HEIGHT - height, height }
}))
const axis = computed(() => {
  const points = props.points
  if (points.length === 0) return []
  return [points[0]!, points[Math.floor(points.length / 2)]!, points.at(-1)!].map(point => point.short)
})
</script>

<template>
  <section :aria-labelledby="titleId" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
    <component :is="headingLevel === 3 ? 'h3' : 'h2'" :id="titleId" class="text-lg font-semibold text-foreground">
      {{ title }}
    </component>
    <slot />
    <figure class="mt-4" :aria-labelledby="captionId">
      <figcaption :id="captionId" class="text-sm text-muted-foreground">
        {{ summary }}
      </figcaption>
      <div class="mt-4" aria-hidden="true">
        <div class="flex items-start gap-2">
          <span class="-mt-2 w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{{ maxLabel }}</span>
          <!-- min-w-0 : comme UploadsChart, le SVG en w-full ne rétrécissait pas sous 100 % et dépassait de la largeur
               du libellé (w-10 + gap-2) : défilement horizontal de la page sur un écran étroit. -->
          <svg :viewBox="`0 0 ${Math.max(1, points.length) * WIDTH} ${HEIGHT}`" preserveAspectRatio="none" class="h-32 w-full min-w-0 overflow-visible" focusable="false">
            <line x1="0" :x2="points.length * WIDTH" :y1="HEIGHT" :y2="HEIGHT" class="stroke-border" stroke-width="1" vector-effect="non-scaling-stroke" />
            <line x1="0" :x2="points.length * WIDTH" y1="0" y2="0" class="stroke-border" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />
            <rect
              v-for="bar in bars"
              :key="bar.key"
              :x="bar.x"
              :y="bar.y"
              :width="WIDTH - GAP"
              :height="bar.height"
              rx="2"
              class="fill-primary"
            >
              <title>{{ barTitle(bar) }}</title>
            </rect>
          </svg>
        </div>
        <div class="mt-1 flex justify-between pl-12 text-xs text-muted-foreground">
          <span v-for="(label, index) in axis" :key="index">{{ label }}</span>
        </div>
      </div>
    </figure>
    <details class="mt-4 text-sm">
      <summary class="cursor-pointer font-medium text-primary">
        {{ t('stats.chart.table') }}
      </summary>
      <div class="mt-3 max-h-64 overflow-auto rounded-lg border border-border" tabindex="0" role="region" :aria-label="t('stats.chart.table')">
        <table class="w-full text-left">
          <caption class="sr-only">
            {{ title }}
          </caption>
          <thead class="sticky top-0 bg-surface text-muted-foreground">
            <tr>
              <th scope="col" class="px-3 py-2 font-medium">
                {{ periodLabel }}
              </th>
              <th v-for="column in columns" :key="column.key" scope="col" class="px-3 py-2 text-right font-medium">
                {{ column.label }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-for="point in [...points].reverse()" :key="point.key">
              <th scope="row" class="px-3 py-1.5 font-normal text-foreground">
                {{ point.long }}
              </th>
              <td v-for="column in columns" :key="column.key" class="px-3 py-1.5 text-right text-foreground tabular-nums">
                {{ point.cells[column.key] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </section>
</template>
