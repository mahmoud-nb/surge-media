<script setup lang="ts">
/**
 * Bloc de code : région défilable focalisable et nommée (WCAG 2.1.1, axe « scrollable-region-focusable »), texte
 * brut tout de suite puis jetons colorés par Shiki (chargé à la demande). Bouton « Copier » facultatif, annoncé.
 */
import { Check, Copy } from '@lucide/vue'
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { CodeLanguage } from '../codegen'
import { type CodeToken, tokenize } from '../codegen/highlight'
import { useI18n } from '../i18n'
import { cn } from '../lib/cn'

const props = withDefaults(defineProps<{
  code: string
  language: CodeLanguage
  /** Nom accessible de la région (« Code Vue : SmImageExample.vue »). */
  label: string
  copyable?: boolean
  /** Hauteur limitée (défilement vertical dans la région focalisable). */
  scroll?: boolean
  class?: string
}>(), {
  copyable: true,
  scroll: false,
  class: undefined,
})

const { t } = useI18n()
const lines = shallowRef<CodeToken[][] | null>(null)
const status = ref('')
const copied = ref(false)
let request = 0
let timer: ReturnType<typeof setTimeout> | undefined

watch(() => [props.code, props.language] as const, async ([code, language]) => {
  const current = ++request
  lines.value = null
  try {
    const tokens = await tokenize(code, language)
    if (current === request) lines.value = tokens
  }
  catch {
    // Texte brut : la coloration n'est qu'un confort.
  }
}, { immediate: true })

const FONT_STYLES = { italic: 1, bold: 2, underline: 4 } as const

function tokenStyle(token: CodeToken) {
  const style = token.fontStyle ?? 0
  return {
    color: token.color,
    fontStyle: style & FONT_STYLES.italic ? 'italic' : undefined,
    fontWeight: style & FONT_STYLES.bold ? '600' : undefined,
    textDecoration: style & FONT_STYLES.underline ? 'underline' : undefined,
  }
}

async function copy() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(props.code)
    status.value = t('code.copied')
    copied.value = true
  }
  catch {
    status.value = t('code.copyFailed')
  }
  timer = setTimeout(() => {
    copied.value = false
    status.value = ''
  }, 3000)
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div :class="cn('relative rounded-xl border border-border bg-background', props.class)">
    <div
      role="region"
      :aria-label="props.label"
      tabindex="0"
      :class="cn('overflow-x-auto rounded-xl p-4 font-mono text-[0.8125rem] leading-6', props.copyable && 'pr-24', props.scroll && 'max-h-96 overflow-y-auto')"
    >
      <pre class="w-max min-w-full text-(--shiki-foreground)"><code v-if="lines"><span v-for="(line, index) in lines" :key="index" class="block min-h-6"><span v-for="(token, position) in line" :key="position" :style="tokenStyle(token)">{{ token.content }}</span></span></code><code v-else>{{ props.code }}</code></pre>
    </div>
    <button
      v-if="props.copyable"
      type="button"
      class="absolute top-2 right-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      @click="copy"
    >
      <component :is="copied ? Check : Copy" class="size-3.5" aria-hidden="true" />
      {{ t('code.copy') }}
    </button>
    <p class="sr-only" role="status">
      {{ status }}
    </p>
  </div>
</template>
