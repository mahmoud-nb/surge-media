<script setup lang="ts">
/**
 * Recette « Replis et erreurs » (§ 6.3) : les scénarios simulés de l'atelier, côte à côte, sur de vrais médias
 * publics (rien n'est envoyé au serveur). Chaque carte ouvre l'atelier sur le même média et le même scénario.
 */
import type { Media } from '@surge-media/client'
import { ArrowRight } from '@lucide/vue'
import { SmAudio, SmImage, SmVideo } from '@surge-media/vue'
import { type Component, computed, useId } from 'vue'
import { useMediaCatalog } from '../data/catalog'
import type { WorkbenchPage } from '../docs'
import type { ScenarioDoc } from '../docs/schema'
import { ALL_MISSING, DERIVED_MISSING, NO_POSTER, UNPLAYABLE, VIDEO_FAILED, VIDEO_PROCESSING } from '../docs/scenarios'
import { useI18n } from '../i18n'
import UiPageHeader from '../ui/UiPageHeader.vue'

const { t, locale } = useI18n()
const baseId = useId()
const images = useMediaCatalog('image', { visibility: 'public' })
const videos = useMediaCatalog('video', { visibility: 'public' })
const sounds = useMediaCatalog('audio', { visibility: 'public' })

// Images fluides : une largeur fixe garderait son cadre d'erreur à 320 px sur un écran plus étroit.
const SIZES = '(min-width: 640px) 320px, 100vw'

interface Card {
  scenario: ScenarioDoc
  page: WorkbenchPage
  slug: string
  name: string
  component: Component
  props: Record<string, unknown>
  media: Media | null
}

const cards = computed<Card[]>(() => {
  const image = images.state.value.items[0] ?? null
  const video = videos.state.value.items[0] ?? null
  const sound = sounds.state.value.items[0] ?? null
  return [
    { scenario: DERIVED_MISSING, page: 'images', slug: 'sm-image', name: 'SmImage', component: SmImage, props: { aspect: '3/2', sizes: SIZES }, media: image },
    { scenario: ALL_MISSING, page: 'images', slug: 'sm-image', name: 'SmImage', component: SmImage, props: { aspect: '3/2', sizes: SIZES }, media: image },
    { scenario: VIDEO_PROCESSING, page: 'videos', slug: 'sm-video', name: 'SmVideo', component: SmVideo, props: {}, media: video },
    { scenario: VIDEO_FAILED, page: 'videos', slug: 'sm-video', name: 'SmVideo', component: SmVideo, props: {}, media: video },
    { scenario: UNPLAYABLE, page: 'videos', slug: 'sm-video', name: 'SmVideo', component: SmVideo, props: {}, media: video },
    { scenario: NO_POSTER, page: 'audio', slug: 'sm-audio', name: 'SmAudio', component: SmAudio, props: {}, media: sound },
  ]
})

function simulated(card: Card): Media | null {
  return card.media && card.scenario.apply(card.media)
}

function workbenchLink(card: Card) {
  const query: Record<string, string> = { scenario: card.scenario.id }
  if (card.media) query.media = card.media.id
  for (const [name, value] of Object.entries(card.props)) query[name] = String(value)
  return { name: card.page, params: { locale: locale.value, component: card.slug }, query }
}
</script>

<template>
  <UiPageHeader />
  <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-6">
    <template v-for="card in cards" :key="`${card.slug}:${card.scenario.id}`">
      <li v-if="card.media" class="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
        <component :is="card.component" :key="card.scenario.id" :media="simulated(card)" v-bind="{ ...card.props, ...card.scenario.props }" />
        <p :id="`${baseId}-${card.slug}-${card.scenario.id}`" class="text-sm font-medium">
          <span class="font-mono">{{ card.name }}</span> · {{ card.scenario.title[locale] }}
        </p>
        <RouterLink
          :to="workbenchLink(card)"
          :aria-describedby="`${baseId}-${card.slug}-${card.scenario.id}`"
          class="mt-auto inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2"
        >
          {{ t('fallbacks.open') }}
          <ArrowRight class="size-4" aria-hidden="true" />
        </RouterLink>
      </li>
    </template>
  </ul>
</template>
