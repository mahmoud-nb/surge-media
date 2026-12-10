<script setup lang="ts">
/**
 * En-tête (repère `banner`) : menu mobile, logo, versions des paquets, liens du projet, langue et thème.
 * Sous 1024 px, la navigation passe dans un panneau latéral (MobileNav).
 */
import { BookOpen, Menu, MonitorPlay } from '@lucide/vue'
import { computed } from 'vue'
import { config, DEMO_URL, REPOSITORY_URL, websiteUrl } from '../config'
import { useI18n } from '../i18n'
import UiBadge from '../ui/UiBadge.vue'
import AppLogo from './AppLogo.vue'
import GithubIcon from './GithubIcon.vue'
import LocaleSwitcher from './LocaleSwitcher.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'

defineEmits<{ openMenu: [] }>()

const { t, locale } = useI18n()

const links = computed(() => [
  { href: websiteUrl(locale.value, 'reference/sdks/'), label: t('header.docs'), icon: BookOpen },
  { href: DEMO_URL, label: t('header.demo'), icon: MonitorPlay },
])
</script>

<template>
  <header class="glass sticky top-0 z-30 border-b border-border">
    <div class="flex h-16 items-center gap-3 px-4 sm:px-6">
      <button
        type="button"
        class="inline-flex size-10 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-muted lg:hidden"
        @click="$emit('openMenu')"
      >
        <Menu class="size-5" aria-hidden="true" />
        <span class="sr-only">{{ t('header.openMenu') }}</span>
      </button>
      <RouterLink :to="{ name: 'home', params: { locale } }" class="rounded-lg">
        <AppLogo />
      </RouterLink>
      <UiBadge variant="primary" class="hidden font-mono lg:inline-flex" :title="t('app.versionTitle', config.versions)">
        {{ t('app.versionBadge', { version: config.versions.vue }) }}
      </UiBadge>

      <div class="flex-1" />

      <nav :aria-label="t('header.links')" class="hidden md:block">
        <ul class="flex items-center gap-1">
          <li v-for="link in links" :key="link.href">
            <!-- Libellés visibles à partir de xl ; plus étroit, icône seule (nom lu et en infobulle) : l'en-tête tient sur une ligne. -->
            <a :href="link.href" :title="link.label" class="inline-flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground xl:px-3">
              <component :is="link.icon" class="size-4" aria-hidden="true" />
              <span class="max-xl:sr-only">{{ link.label }}</span>
            </a>
          </li>
          <li>
            <a :href="REPOSITORY_URL" class="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" :title="t('header.github')">
              <GithubIcon class="size-4" />
              <span class="sr-only">{{ t('header.github') }}</span>
            </a>
          </li>
        </ul>
      </nav>
      <LocaleSwitcher />
      <ThemeSwitcher class="hidden sm:block" />
    </div>
  </header>
</template>
