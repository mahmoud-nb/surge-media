<script setup lang="ts">
/** Référence de la fiche (§ 6.2) : props (nom, type, défaut, description), événements (charge utile), emplacements. */
import { computed, useId } from 'vue'
import { jsLiteral } from '../codegen/format'
import type { ComponentDoc } from '../docs/schema'
import { defaultValue } from '../docs/values'
import { useI18n } from '../i18n'

const props = defineProps<{ doc: ComponentDoc }>()

const { t, locale } = useI18n()
const titleId = useId()
const propsId = useId()
const eventsId = useId()
const slotsId = useId()

const rows = computed(() => Object.entries(props.doc.props).map(([name, prop]) => {
  const value = defaultValue(prop)
  return { name, prop, fallback: value === undefined ? '—' : jsLiteral(value) }
}))
const events = computed(() => Object.entries(props.doc.events))
const slots = computed(() => Object.entries(props.doc.slots ?? {}))

const CELL = 'px-3 py-2 align-top'
</script>

<template>
  <section :aria-labelledby="titleId" class="space-y-6">
    <h2 :id="titleId" class="text-xl font-semibold tracking-tight">
      {{ t('reference.title') }}
    </h2>

    <div class="space-y-2">
      <h3 :id="propsId" class="text-base font-semibold">
        {{ t('reference.props') }}
      </h3>
      <div class="overflow-x-auto rounded-xl border border-border" role="region" :aria-labelledby="`${titleId} ${propsId}`" tabindex="0">
        <table class="w-full min-w-[40rem] text-left text-sm">
          <thead class="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" :class="CELL">
                {{ t('reference.name') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.type') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.default') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.description') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.name" class="border-t border-border">
              <th scope="row" :class="[CELL, 'font-mono font-medium']">
                {{ row.name }}
              </th>
              <td :class="[CELL, 'font-mono text-xs']">
                {{ row.prop.type }}
              </td>
              <td :class="[CELL, 'font-mono text-xs']">
                {{ row.fallback }}
              </td>
              <td :class="[CELL, 'text-muted-foreground']">
                {{ row.prop.description[locale] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="events.length > 0" class="space-y-2">
      <h3 :id="eventsId" class="text-base font-semibold">
        {{ t('reference.events') }}
      </h3>
      <div class="overflow-x-auto rounded-xl border border-border" role="region" :aria-labelledby="`${titleId} ${eventsId}`" tabindex="0">
        <table class="w-full min-w-[32rem] text-left text-sm">
          <thead class="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" :class="CELL">
                {{ t('reference.name') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.payload') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.description') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="[name, event] in events" :key="name" class="border-t border-border">
              <th scope="row" :class="[CELL, 'font-mono font-medium']">
                @{{ name }}
              </th>
              <td :class="[CELL, 'font-mono text-xs']">
                {{ event.payload }}
              </td>
              <td :class="[CELL, 'text-muted-foreground']">
                {{ event.description[locale] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="slots.length > 0" class="space-y-2">
      <h3 :id="slotsId" class="text-base font-semibold">
        {{ t('reference.slots') }}
      </h3>
      <div class="overflow-x-auto rounded-xl border border-border" role="region" :aria-labelledby="`${titleId} ${slotsId}`" tabindex="0">
        <table class="w-full min-w-[32rem] text-left text-sm">
          <thead class="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" :class="CELL">
                {{ t('reference.name') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.slotProps') }}
              </th>
              <th scope="col" :class="CELL">
                {{ t('reference.description') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="[name, slot] in slots" :key="name" class="border-t border-border">
              <th scope="row" :class="[CELL, 'font-mono font-medium']">
                #{{ name }}
              </th>
              <td :class="[CELL, 'font-mono text-xs']">
                {{ slot.props }}
              </td>
              <td :class="[CELL, 'text-muted-foreground']">
                {{ slot.description[locale] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
