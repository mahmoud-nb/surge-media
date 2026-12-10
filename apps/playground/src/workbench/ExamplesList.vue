<script setup lang="ts">
/** Exemples de la fiche (§ 6.2) : chaque carte charge ses props (et son scénario) dans l'atelier et l'annonce. */
import { computed, ref, useId } from 'vue'
import { vueAttribute, vueTag } from '../codegen/format'
import { type ComponentDoc, type ExampleDoc, findScenario } from '../docs/schema'
import { useI18n } from '../i18n'

const props = defineProps<{ doc: ComponentDoc }>()
const emit = defineEmits<{ apply: [example: ExampleDoc] }>()

const { t, locale } = useI18n()
const titleId = useId()
const status = ref('')

const cards = computed(() => props.doc.examples.map((example) => {
  const attributes = Object.entries(example.props).map(([name, value]) => vueAttribute(name, value))
  return {
    example,
    code: attributes.length > 0 ? vueTag(props.doc.name, attributes, '') : `<${props.doc.name} />`,
    scenario: example.scenario ? findScenario(props.doc, example.scenario)?.title[locale.value] : undefined,
  }
}))

function apply(example: ExampleDoc) {
  emit('apply', example)
  status.value = ''
  requestAnimationFrame(() => (status.value = t('examples.loaded', { title: example.title[locale.value] })))
}
</script>

<template>
  <section :aria-labelledby="titleId">
    <h2 :id="titleId" class="text-xl font-semibold tracking-tight">
      {{ t('examples.title') }}
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      {{ t('examples.description') }}
    </p>
    <p class="sr-only" role="status">
      {{ status }}
    </p>
    <ul class="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3">
      <li v-for="card in cards" :key="card.example.id">
        <button
          type="button"
          class="flex h-full w-full flex-col gap-2 rounded-xl border border-border bg-surface p-4 text-left transition-colors hover:border-primary hover:bg-primary-soft"
          @click="apply(card.example)"
        >
          <span class="text-sm font-semibold">{{ card.example.title[locale] }}</span>
          <code class="font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">{{ card.code }}</code>
          <span v-if="card.scenario" class="text-xs text-muted-foreground">{{ t('examples.scenario', { title: card.scenario }) }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>
