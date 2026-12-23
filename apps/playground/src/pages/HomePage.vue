<script setup lang="ts">
/**
 * Accueil (§ 3.1) : titre, trois cartes vivantes tirées de la démo (image recadrée sur son point d'intérêt, vidéo
 * d'ambiance, lecteur audio), installation en une ligne (npm / pnpm / yarn), puis les pages par genre et les outils.
 */
import { ArrowRight, AudioLines, BookOpen, Film, Image, LayoutGrid, Link2, Package, Shapes, Upload } from '@lucide/vue'
import { SmAudio, SmImage, SmVideo } from '@surge-media/vue'
import { computed } from 'vue'
import { REPOSITORY_URL, websiteUrl } from '../config'
import { useMediaCatalog, useProject } from '../data/catalog'
import { useI18n } from '../i18n'
import GithubIcon from '../shell/GithubIcon.vue'
import UiButton from '../ui/UiButton.vue'
import InstallTabs from './InstallTabs.vue'

const { t, locale } = useI18n()
const project = useProject()
const images = useMediaCatalog('image', { visibility: 'public' })
const videos = useMediaCatalog('video', { visibility: 'public' })
const sounds = useMediaCatalog('audio', { visibility: 'public' })

const image = computed(() => {
  const items = images.state.value.items
  return items.find(item => item.focalPoint !== null) ?? items[0] ?? null
})
const video = computed(() => videos.state.value.items[0] ?? null)
const sound = computed(() => sounds.state.value.items[0] ?? null)

const CARDS = [
  { route: 'images', icon: Image, title: 'nav.items.images', text: 'home.cards.images' },
  { route: 'videos', icon: Film, title: 'nav.items.videos', text: 'home.cards.videos' },
  { route: 'audio', icon: AudioLines, title: 'nav.items.audio', text: 'home.cards.audio' },
  { route: 'media', icon: Shapes, title: 'nav.items.media', text: 'home.cards.media' },
  { route: 'browse', icon: LayoutGrid, title: 'nav.items.browse', text: 'home.cards.browse' },
  { route: 'upload', icon: Upload, title: 'nav.items.upload', text: 'home.cards.upload' },
  { route: 'url-builder', icon: Link2, title: 'nav.items.urlBuilder', text: 'home.cards.urlBuilder' },
] as const

const projectLine = computed(() => project.value
  ? t('home.project', { policy: project.value.transformPolicy, formats: project.value.transformFormats.join(', '), max: project.value.transformMaxDimension })
  : t('home.projectPending'))

const LIVE = 'flex flex-col overflow-hidden rounded-2xl border border-border bg-surface'
const LIVE_LINK = 'inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2'
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <section class="hero-glow -mx-4 -mt-8 rounded-b-3xl px-4 pt-12 pb-10 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10 lg:pt-16">
      <p class="text-sm font-semibold tracking-wide text-primary uppercase">
        {{ t('home.eyebrow') }}
      </p>
      <h1 class="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
        {{ t('home.title') }} <span class="text-gradient">{{ t('home.titleAccent') }}</span>
      </h1>
      <p class="mt-5 max-w-2xl text-lg text-muted-foreground">
        {{ t('home.intro') }}
      </p>
      <div class="mt-8 flex flex-wrap gap-3">
        <UiButton size="lg" :to="{ name: 'install', params: { locale } }">
          <Package aria-hidden="true" />
          {{ t('home.start') }}
        </UiButton>
        <UiButton size="lg" variant="outline" :to="{ name: 'images', params: { locale } }">
          {{ t('home.workbench') }}
          <ArrowRight aria-hidden="true" />
        </UiButton>
        <UiButton size="lg" variant="ghost" :href="websiteUrl(locale, 'reference/sdks/')">
          <BookOpen aria-hidden="true" />
          {{ t('home.docs') }}
        </UiButton>
        <UiButton size="lg" variant="ghost" :href="REPOSITORY_URL">
          <GithubIcon aria-hidden="true" />
          GitHub
        </UiButton>
      </div>
    </section>

    <section class="mt-10" aria-labelledby="home-live">
      <h2 id="home-live" class="text-lg font-semibold">
        {{ t('home.live') }}
      </h2>
      <ul class="mt-4 grid gap-4 md:grid-cols-3">
        <li :class="LIVE">
          <SmImage v-if="image" :media="image" aspect="4/3" sizes="(min-width: 768px) 33vw, 100vw" priority />
          <div class="flex flex-1 flex-col gap-2 p-4">
            <p class="text-sm text-muted-foreground">
              {{ t('home.liveImage') }}
            </p>
            <RouterLink :to="{ name: 'focal-point', params: { locale } }" :class="[LIVE_LINK, 'mt-auto']">
              {{ t('nav.items.focalPoint') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </div>
        </li>
        <li :class="LIVE">
          <SmVideo v-if="video" :media="video" ambient :label="t('home.liveVideoLabel')" />
          <div class="flex flex-1 flex-col gap-2 p-4">
            <p class="text-sm text-muted-foreground">
              {{ t('home.liveVideo') }}
            </p>
            <RouterLink :to="{ name: 'videos', params: { locale }, query: video ? { media: video.id, ambient: 'true' } : {} }" :class="[LIVE_LINK, 'mt-auto']">
              {{ t('nav.items.videos') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </div>
        </li>
        <li :class="LIVE">
          <div v-if="sound" class="p-4 pb-0">
            <SmAudio :media="sound" :cover-size="64" :transcript="false" />
          </div>
          <div class="flex flex-1 flex-col gap-2 p-4">
            <p class="text-sm text-muted-foreground">
              {{ t('home.liveAudio') }}
            </p>
            <RouterLink :to="{ name: 'audio', params: { locale } }" :class="[LIVE_LINK, 'mt-auto']">
              {{ t('nav.items.audio') }}
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </div>
        </li>
      </ul>
    </section>

    <section class="mt-12" aria-labelledby="home-install">
      <h2 id="home-install" class="text-lg font-semibold">
        {{ t('home.install') }}
      </h2>
      <div class="mt-3 max-w-2xl">
        <InstallTabs />
      </div>
      <p class="mt-2 text-sm text-muted-foreground">
        {{ t('home.installHint') }}
        <RouterLink :to="{ name: 'install', params: { locale } }" class="font-medium text-primary underline underline-offset-2">
          {{ t('home.installMore') }}
        </RouterLink>
      </p>
    </section>

    <section class="mt-12" aria-labelledby="home-kinds">
      <h2 id="home-kinds" class="text-lg font-semibold">
        {{ t('home.sectionsTitle') }}
      </h2>
      <ul class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="card in CARDS" :key="card.route">
          <RouterLink
            :to="{ name: card.route, params: { locale } }"
            class="group flex h-full gap-4 rounded-2xl border border-border bg-surface p-5 transition-colors hover:border-border-strong hover:bg-surface-raised"
          >
            <span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
              <component :is="card.icon" class="size-5" aria-hidden="true" />
            </span>
            <span>
              <span class="flex items-center gap-1.5 font-semibold">
                {{ t(card.title) }}
                <ArrowRight class="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
              <span class="mt-1 block text-sm text-muted-foreground">{{ t(card.text) }}</span>
            </span>
          </RouterLink>
        </li>
      </ul>
      <p class="mt-6 text-sm text-muted-foreground">
        {{ projectLine }}
      </p>
    </section>
  </div>
</template>
