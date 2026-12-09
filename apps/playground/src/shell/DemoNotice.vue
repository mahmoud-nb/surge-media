<script setup lang="ts">
/**
 * Bandeau du mode démo (PG17) : données de la démo publique, remises à zéro à heures fixes. L'heure de la
 * prochaine remise à zéro est calculée ici (créneaux alignés sur minuit UTC), sans appeler le core, et affichée
 * à l'heure locale du visiteur. Repère nommé (`region`) : tout le contenu est dans un repère. Texte présent dès
 * l'affichage : pas de région live.
 */
import { Clock } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { config } from '../config'
import { useI18n } from '../i18n'
import { nextDemoReset } from '../lib/demo'

const { t, locale } = useI18n()
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  timer = setInterval(() => (now.value = Date.now()), 30_000)
})
onBeforeUnmount(() => clearInterval(timer))

const interval = config.demoResetInterval
const time = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' })
  .format(new Date(nextDemoReset(now.value, interval))))
const text = computed(() => interval % 60 === 0
  ? t('demo.notice', { hours: interval / 60, time: time.value })
  : t('demo.noticeMinutes', { minutes: interval, time: time.value }))
</script>

<template>
  <section :aria-label="t('demo.label')" class="border-b border-border bg-primary-soft px-4 py-2 text-sm text-foreground sm:px-6">
    <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Clock class="size-4 shrink-0 text-primary" aria-hidden="true" />
      <span>{{ text }}</span>
      <span class="text-muted-foreground">{{ t('demo.personalData') }}</span>
    </p>
  </section>
</template>
