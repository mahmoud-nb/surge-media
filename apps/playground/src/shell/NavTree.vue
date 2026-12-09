<script setup lang="ts">
/**
 * Navigation du playground : une liste par section, titrée (`aria-labelledby`). Le lien de la page courante porte
 * `aria-current="page"` (RouterLink). Les entrées « Bientôt » ne sont pas des liens : texte et pastille.
 */
import { useId } from 'vue'
import { useI18n } from '../i18n'
import UiBadge from '../ui/UiBadge.vue'
import { NAVIGATION } from './navigation'

const { t, locale } = useI18n()
const base = useId()
</script>

<template>
  <div class="space-y-6">
    <div v-for="section in NAVIGATION" :key="section.id">
      <p :id="`${base}-${section.id}`" class="mb-2 px-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {{ t(section.label) }}
      </p>
      <ul :aria-labelledby="`${base}-${section.id}`" class="space-y-0.5">
        <li v-for="item in section.items" :key="item.label">
          <RouterLink
            v-if="item.route"
            :to="{ name: item.route, params: { locale } }"
            class="group flex min-h-9 items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-primary-soft aria-[current=page]:text-primary"
          >
            <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
            {{ t(item.label) }}
          </RouterLink>
          <span v-else class="flex min-h-9 items-center gap-2.5 px-3 py-1.5 text-sm text-muted-foreground">
            <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
            <span class="flex-1">{{ t(item.label) }}</span>
            <UiBadge>{{ t('nav.soonBadge') }}</UiBadge>
          </span>
        </li>
      </ul>
    </div>
  </div>
</template>
