<script setup lang="ts">
/**
 * Code de l'atelier (PG9, PG10) : un onglet par cible (Client JavaScript, Vue ; React et Svelte « Bientôt », sans
 * code inventé), le code de l'exemple (props modifiées seulement) puis la configuration repliable. La cible choisie
 * est gardée dans le navigateur ; « Copier le lien » copie l'adresse de l'état (PG11).
 */
import { ChevronRight, Link2 } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { CODE_TARGETS, type CodeTarget, type GeneratedCode } from '../codegen'
import { config, REPOSITORY_URL } from '../config'
import type { ComponentDoc } from '../docs/schema'
import type { PropValues } from '../docs/values'
import { useI18n } from '../i18n'
import UiAlert from '../ui/UiAlert.vue'
import UiCodeBlock from '../ui/UiCodeBlock.vue'
import UiTabs, { type TabItem } from '../ui/UiTabs.vue'

const props = defineProps<{
  doc: ComponentDoc
  values: PropValues
  mediaId: string | null
  /** Statistiques allumées dans l'aperçu : option `analytics` dans le code. */
  analytics?: boolean
}>()

type TargetId = CodeTarget['id']
const STORAGE_KEY = 'playground-code-target'

function storedTarget(): TargetId {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    if (CODE_TARGETS.some(target => target.id === value && target.status === 'ready')) return value as TargetId
  }
  catch {}
  return 'vue'
}

const { t, locale } = useI18n()
const titleId = useId()
const active = ref<TargetId>(storedTarget())
const status = ref('')
let timer: ReturnType<typeof setTimeout> | undefined

watch(active, (value) => {
  try {
    if (CODE_TARGETS.find(target => target.id === value)?.status === 'ready') localStorage.setItem(STORAGE_KEY, value)
  }
  catch {}
})

const items = computed<TabItem<TargetId>[]>(() => CODE_TARGETS.map(target => ({
  value: target.id,
  label: target.label,
  badge: target.status === 'soon' ? t('code.soonBadge') : undefined,
})))

const generated = computed(() => {
  const context = {
    doc: props.doc,
    props: props.values,
    mediaId: props.mediaId,
    analytics: props.analytics,
    connection: { baseUrl: config.baseUrl, projectId: config.projectId, publishableKey: config.publishableKey },
    locale: locale.value,
    t,
  }
  return Object.fromEntries(CODE_TARGETS.map(target => [target.id, target.generate?.(context) ?? null])) as Record<TargetId, GeneratedCode | null>
})

const packageName = (target: CodeTarget) => `@surge-media/${target.id}`

async function copyLink() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(location.href)
    status.value = t('code.linkCopied')
  }
  catch {
    status.value = t('code.copyFailed')
  }
  timer = setTimeout(() => (status.value = ''), 3000)
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section :aria-labelledby="titleId" class="min-w-0">
    <h2 :id="titleId" class="sr-only">
      {{ t('code.title') }}
    </h2>
    <UiTabs v-model="active" :items="items" :label="t('code.targets')">
      <template #actions>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          @click="copyLink"
        >
          <Link2 class="size-3.5" aria-hidden="true" />
          {{ t('code.copyLink') }}
        </button>
        <p class="sr-only" role="status">
          {{ status }}
        </p>
      </template>
      <template v-for="target in CODE_TARGETS" :key="target.id" #[target.id]>
        <UiAlert v-if="target.status === 'soon'">
          <p>{{ t('code.soon', { package: packageName(target) }) }}</p>
          <a :href="`${REPOSITORY_URL}/releases`" class="mt-2 inline-block font-medium text-primary underline underline-offset-2">
            {{ t('code.soonLink') }}
          </a>
        </UiAlert>
        <UiAlert v-else-if="!generated[target.id]">
          <p>{{ t('code.unavailable') }}</p>
        </UiAlert>
        <div v-else class="space-y-3">
          <UiCodeBlock
            :code="generated[target.id]!.main.code"
            :language="generated[target.id]!.main.language"
            :label="t('code.region', { target: target.label, file: generated[target.id]!.main.file ?? '' })"
          />
          <details class="group rounded-xl border border-border">
            <summary class="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl px-4 text-sm font-medium hover:bg-muted [&::-webkit-details-marker]:hidden">
              <ChevronRight class="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
              {{ t('code.setup') }}
            </summary>
            <div class="space-y-3 border-t border-border p-4">
              <div v-for="block in generated[target.id]!.setup" :key="`${block.file}:${block.language}`" class="space-y-1.5">
                <p v-if="block.file" class="font-mono text-xs text-muted-foreground">
                  {{ block.file }}
                </p>
                <UiCodeBlock :code="block.code" :language="block.language" :label="t('code.region', { target: target.label, file: block.file ?? block.language })" />
              </div>
            </div>
          </details>
        </div>
      </template>
    </UiTabs>
  </section>
</template>
