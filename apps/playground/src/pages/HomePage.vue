<script setup lang="ts">
/**
 * Accueil (PG-1) : présentation, installation, un lien par genre de média. L'accueil définitif (cartes vivantes
 * tirées de la démo, effets Lumen) vient avec les pages des composants (PG-3).
 */
import { ArrowRight, AudioLines, BookOpen, Film, Image, Upload } from '@lucide/vue'
import { computed } from 'vue'
import { websiteUrl } from '../config'
import { useProject } from '../data/catalog'
import { useI18n } from '../i18n'
import UiButton from '../ui/UiButton.vue'

const { t, locale } = useI18n()
const project = useProject()

const CARDS = [
  { route: 'images', icon: Image, title: 'nav.items.images', text: 'home.cards.images' },
  { route: 'videos', icon: Film, title: 'nav.items.videos', text: 'home.cards.videos' },
  { route: 'audio', icon: AudioLines, title: 'nav.items.audio', text: 'home.cards.audio' },
  { route: 'upload', icon: Upload, title: 'nav.items.upload', text: 'home.cards.upload' },
] as const

const projectLine = computed(() => project.value
  ? t('home.project', { policy: project.value.transformPolicy, formats: project.value.transformFormats.join(', '), max: project.value.transformMaxDimension })
  : t('home.projectPending'))
</script>

<template>
  <div class="mx-auto max-w-5xl">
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
        <UiButton size="lg" :to="{ name: 'images', params: { locale } }">
          {{ t('home.start') }}
          <ArrowRight aria-hidden="true" />
        </UiButton>
        <UiButton size="lg" variant="outline" :href="websiteUrl(locale, 'reference/sdks/')">
          <BookOpen aria-hidden="true" />
          {{ t('home.docs') }}
        </UiButton>
      </div>
    </section>

    <section class="mt-12" aria-labelledby="home-install">
      <h2 id="home-install" class="text-lg font-semibold">
        {{ t('home.install') }}
      </h2>
      <pre class="mt-3 overflow-x-auto rounded-xl border border-border bg-surface p-4 font-mono text-sm" tabindex="0" :aria-labelledby="'home-install'"><code>npm install @surge-media/vue</code></pre>
      <p class="mt-2 text-sm text-muted-foreground">
        {{ t('home.installHint') }}
      </p>
    </section>

    <section class="mt-12" aria-labelledby="home-kinds">
      <h2 id="home-kinds" class="text-lg font-semibold">
        {{ t('home.sectionsTitle') }}
      </h2>
      <ul class="mt-4 grid gap-4 sm:grid-cols-2">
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
