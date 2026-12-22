<script setup lang="ts">
/**
 * Inspecteur (PG16) : HTML rendu par le composant, fichiers réellement chargés (format, largeur, poids comparé à
 * l'original : l'argument du produit, sur des données réelles), journal des événements et lots du signal des
 * composants (option `analytics`, AN-3 : ce que les composants envoient, sans l'identifiant).
 */
import type { Media } from '@surge-media/client'
import { formatBytes } from '@surge-media/client'
import { computed, ref, toRef, useId } from 'vue'
import { useI18n } from '../i18n'
import UiAlert from '../ui/UiAlert.vue'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiTabs, { type TabItem } from '../ui/UiTabs.vue'
import { formatLabel, type ResourceDetails, useResourceDetails } from './resources'
import type { LoggedEvent, LoggedSignal } from './state'
import type { PreviewResource, SignalStatus } from '../preview/bridge'

const props = defineProps<{
  html: string
  resources: PreviewResource[]
  events: LoggedEvent[]
  media: Media | null
  /** Le composant mesure des vues ou des lectures : onglet « Signal ». */
  measures?: boolean
  /** Statistiques allumées dans l'aperçu. */
  analytics?: boolean
  signals?: LoggedSignal[]
  signalStatus?: SignalStatus | null
}>()
const emit = defineEmits<{ clear: [], clearSignals: [], flush: [] }>()

type Tab = 'html' | 'requests' | 'events' | 'signal'
const { t, locale } = useI18n()
const titleId = useId()
const active = ref<Tab>('html')
const details = useResourceDetails(toRef(props, 'resources'))
const signals = computed(() => props.signals ?? [])

const items = computed<TabItem<Tab>[]>(() => [
  { value: 'html', label: t('inspector.html') },
  { value: 'requests', label: t('inspector.requests'), badge: details.value.length > 0 ? String(details.value.length) : undefined },
  { value: 'events', label: t('inspector.events'), badge: props.events.length > 0 ? String(props.events.length) : undefined },
  ...(props.measures
    ? [{ value: 'signal' as const, label: t('inspector.signal'), badge: signals.value.length > 0 ? String(signals.value.length) : undefined }]
    : []),
])

/** Message d'état : statistiques coupées, projet en cours de lecture, signal accepté, refusé ou coupé par GPC. */
const signalMessage = computed(() => {
  if (!props.analytics) return t('inspector.signalOff')
  switch (props.signalStatus) {
    case 'accepted': return t('inspector.signalAccepted')
    case 'refused': return t('inspector.signalRefused')
    case 'gpc': return t('inspector.signalGpc')
    default: return t('inspector.signalWaiting')
  }
})

/** « view × 2 · play × 1 » : types du lot, dans l'ordre d'arrivée. */
function batchSummary(signal: LoggedSignal): string {
  const counts = new Map<string, number>()
  for (const event of signal.batch.events) counts.set(event.type, (counts.get(event.type) ?? 0) + 1)
  return [...counts].map(([type, count]) => `${type} × ${count}`).join(' · ')
}

// Déjà indenté par l'iframe (formatNodes) : rien n'est relu ici.
const pretty = computed(() => props.html)

function saving(resource: ResourceDetails): string | null {
  const original = props.media?.size
  if (!resource.size || !original) return null
  const percent = new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' })
    .format(resource.size / original - 1)
  return t('inspector.savingValue', { size: formatBytes(resource.size, locale.value), original: formatBytes(original, locale.value), percent })
}

/** Résumé du premier fichier (à côté des onglets) : « AVIF · 960 px · 142 ko (−94 %) ». */
const summary = computed(() => {
  const first = details.value[0]
  if (!first?.size) return null
  const text = t('inspector.summary', {
    format: formatLabel(first.type) ?? '?',
    width: first.fileWidth,
    size: formatBytes(first.size, locale.value),
  })
  const original = props.media?.size
  if (!original) return text
  const percent = new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' })
    .format(first.size / original - 1)
  return `${text} (${percent})`
})

const time = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))

function fileName(url: string): string {
  try {
    const { pathname } = new URL(url)
    return decodeURIComponent(pathname.split('/').filter(Boolean).slice(-2).join('/'))
  }
  catch {
    return url
  }
}
</script>

<template>
  <section :aria-labelledby="titleId" class="min-w-0">
    <h2 :id="titleId" class="sr-only">
      {{ t('inspector.title') }}
    </h2>
    <UiTabs v-model="active" :items="items" :label="t('inspector.title')">
      <template #actions>
        <p v-if="summary" class="font-mono text-xs text-muted-foreground">
          {{ summary }}
        </p>
      </template>

      <template #html>
        <UiCodeBlock v-if="pretty" :code="pretty" language="html" :label="t('inspector.html')" scroll />
        <p v-else class="text-sm text-muted-foreground">
          {{ t('inspector.noHtml') }}
        </p>
      </template>

      <template #requests>
        <div v-if="details.length > 0" class="overflow-x-auto rounded-xl border border-border" role="region" :aria-label="t('inspector.requests')" tabindex="0">
          <table class="w-full text-left text-sm">
            <thead class="bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('inspector.file') }}
                </th>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('inspector.format') }}
                </th>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('inspector.displayed') }}
                </th>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('inspector.size') }}
                </th>
                <th scope="col" class="px-3 py-2 font-medium">
                  {{ t('inspector.saving') }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="resource in details" :key="resource.url" class="border-t border-border">
                <td class="max-w-72 px-3 py-2">
                  <a :href="resource.url" class="block truncate font-mono text-xs text-primary underline underline-offset-2" target="_blank" rel="noopener">{{ fileName(resource.url) }}</a>
                </td>
                <td class="px-3 py-2 font-mono text-xs">
                  {{ formatLabel(resource.type) ?? t('inspector.unavailable') }}
                </td>
                <td class="px-3 py-2 font-mono text-xs">
                  {{ resource.fileWidth > 0 ? t('workbench.widthValue', { width: resource.fileWidth }) : t('inspector.unavailable') }}
                </td>
                <td class="px-3 py-2 font-mono text-xs whitespace-nowrap">
                  {{ resource.size ? formatBytes(resource.size, locale) : t('inspector.unavailable') }}
                </td>
                <td class="px-3 py-2 text-xs">
                  {{ saving(resource) ?? t('inspector.unavailable') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="text-sm text-muted-foreground">
          {{ t('inspector.noRequests') }}
        </p>
      </template>

      <template #events>
        <div v-if="props.events.length > 0" class="space-y-2">
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-input bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-muted"
            @click="emit('clear')"
          >
            {{ t('inspector.clearEvents') }}
          </button>
          <ol class="divide-y divide-border rounded-xl border border-border">
            <li v-for="event in props.events" :key="event.id" class="px-3 py-2">
              <details class="group">
                <summary class="flex cursor-pointer list-none items-center gap-3 text-sm [&::-webkit-details-marker]:hidden">
                  <time :datetime="new Date(event.at).toISOString()" class="font-mono text-xs text-muted-foreground">{{ time.format(event.at) }}</time>
                  <span class="font-mono font-medium">@{{ event.name }}</span>
                  <span class="sr-only">{{ t('inspector.payload', { name: event.name }) }}</span>
                </summary>
                <UiCodeBlock
                  class="mt-2"
                  :code="JSON.stringify(event.payload, null, 2)"
                  language="json"
                  :label="t('inspector.payload', { name: event.name })"
                  :copyable="false"
                />
              </details>
            </li>
          </ol>
        </div>
        <p v-else class="text-sm text-muted-foreground">
          {{ t('inspector.noEvents') }}
        </p>
      </template>

      <template #signal>
        <div class="space-y-3">
          <UiAlert :variant="props.analytics && props.signalStatus === 'refused' ? 'warning' : 'info'" live>
            {{ signalMessage }}
          </UiAlert>
          <div v-if="(props.analytics && props.signalStatus === 'accepted') || signals.length > 0" class="flex flex-wrap gap-2">
            <button
              v-if="props.analytics && props.signalStatus === 'accepted'"
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-input bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-muted"
              @click="emit('flush')"
            >
              {{ t('inspector.sendNow') }}
            </button>
            <button
              v-if="signals.length > 0"
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-input bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-muted"
              @click="emit('clearSignals')"
            >
              {{ t('inspector.clearBatches') }}
            </button>
          </div>
          <ol v-if="signals.length > 0" class="divide-y divide-border rounded-xl border border-border">
            <li v-for="signal in signals" :key="signal.id" class="px-3 py-2">
              <details class="group">
                <summary class="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 text-sm [&::-webkit-details-marker]:hidden">
                  <time :datetime="new Date(signal.at).toISOString()" class="font-mono text-xs text-muted-foreground">{{ time.format(signal.at) }}</time>
                  <span class="text-xs text-muted-foreground">{{ t('inspector.batchEvents', { count: signal.batch.events.length }) }}</span>
                  <span class="font-mono text-xs">{{ batchSummary(signal) }}</span>
                  <span class="sr-only">{{ t('inspector.batchDetail', { time: time.format(signal.at) }) }}</span>
                </summary>
                <UiCodeBlock
                  class="mt-2"
                  :code="JSON.stringify(signal.batch, null, 2)"
                  language="json"
                  :label="t('inspector.batchDetail', { time: time.format(signal.at) })"
                  :copyable="false"
                />
              </details>
            </li>
          </ol>
          <p v-else-if="props.analytics && props.signalStatus === 'accepted'" class="text-sm text-muted-foreground">
            {{ t('inspector.noBatches') }}
          </p>
        </div>
      </template>
    </UiTabs>
  </section>
</template>
