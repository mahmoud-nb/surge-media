<script setup lang="ts" generic="T extends string">
/**
 * Onglets (motif ARIA des onglets, Reka UI : flèches, Début, Fin ; panneau relié à son onglet). Un emplacement
 * par onglet, nommé d'après sa valeur ; `#actions` : boutons à droite de la liste.
 */
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import UiBadge from './UiBadge.vue'

export interface TabItem<V extends string> {
  value: V
  label: string
  badge?: string
}

const model = defineModel<T>({ required: true })
defineProps<{
  items: readonly TabItem<T>[]
  /** Nom de la liste d'onglets. */
  label: string
}>()
</script>

<template>
  <TabsRoot v-model="model" :unmount-on-hide="false">
    <div class="flex flex-wrap items-end justify-between gap-2 border-b border-border">
      <TabsList :aria-label="label" class="-mb-px flex max-w-full gap-1 overflow-x-auto">
        <TabsTrigger
          v-for="item in items"
          :key="item.value"
          :value="item.value"
          class="inline-flex min-h-10 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
        >
          {{ item.label }}
          <UiBadge v-if="item.badge">
            {{ item.badge }}
          </UiBadge>
        </TabsTrigger>
      </TabsList>
      <div class="flex items-center gap-2 pb-1.5">
        <slot name="actions" />
      </div>
    </div>
    <TabsContent v-for="item in items" :key="item.value" :value="item.value" class="pt-4 focus-visible:outline-offset-4">
      <slot :name="item.value" />
    </TabsContent>
  </TabsRoot>
</template>
