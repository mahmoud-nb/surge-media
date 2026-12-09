<script setup lang="ts">
/**
 * Inspecteur (PG16) : HTML rendu par le composant, fichiers réellement chargés (format, largeur, poids comparé à
 * l'original : l'argument du produit, sur des données réelles) et journal des événements.
 */
import type { Media } from '@surge-media/client'
import { formatBytes } from '@surge-media/client'
import { computed, ref, toRef, useId } from 'vue'
import { useI18n } from '../i18n'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiTabs, { type TabItem } from '../ui/UiTabs.vue'
import { formatHtml } from './format-html'
import { formatLabel, type ResourceDetails, useResourceDetails } from './resources'
import type { LoggedEvent } from './state'
import type { PreviewResource } from '../preview/bridge'

const props = defineProps<{
  html: string
  resources: PreviewResource[]
  events: LoggedEvent[]
  media: Media | null
}>()
const emit = defineEmits<{ clear: [] }>()

type Tab = 'html' | 'requests' | 'events'
const { t, locale } = useI18n()
const titleId = useId()
const active = ref<Tab>('html')
const details = useResourceDetails(toRef(props, 'resources'))

const items = computed<TabItem<Tab>[]>(() => [
  { value: 'html', label: t('inspector.html') },
  { value: 'requests', label: t('inspector.requests'), badge: details.value.length > 0 ? String(details.value.length) : undefined },
  { value: 'events', label: t('inspector.events'), badge: props.events.length > 0 ? String(props.events.length) : undefined },
])

const pretty = computed(() => (props.html ? formatHtml(props.html) : ''))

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
    </UiTabs>
  </section>
</template>
