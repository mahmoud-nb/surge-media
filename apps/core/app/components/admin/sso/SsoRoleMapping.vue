<script setup lang="ts">
/**
 * Tableau « valeur reçue du fournisseur → rôle SurgeMedia » : une ligne par groupe, le rôle le plus élevé l'emporte.
 * Ajouter place le focus dans la nouvelle ligne ; retirer le rend au bouton « Ajouter ».
 */
import { Plus, Trash2 } from '@lucide/vue'
import { SSO_GROUPS_MAX } from '#shared/schemas/sso'

const props = defineProps<{
  id: string
  /** Message d'erreur déjà traduit. */
  error?: string
}>()

const rows = defineModel<{ value: string, role: Role | '' }[]>({ required: true })
const { t } = useI18n()

const addId = `${props.id}-add`
const errorId = `${props.id}-error`
/** La première ligne porte l'identifiant du groupe : c'est là que va le focus en cas d'erreur. */
const rowId = (index: number) => (index === 0 ? props.id : `${props.id}-${index}`)
const roleOptions = computed(() => ROLES.map(role => ({ value: role, label: t(`roles.${role}.label`) })))

async function add() {
  rows.value = [...rows.value, { value: '', role: 'EDITOR' }]
  await nextTick()
  document.getElementById(rowId(rows.value.length - 1))?.focus()
}

async function remove(index: number) {
  rows.value = rows.value.filter((_, i) => i !== index)
  await nextTick()
  document.getElementById(rows.value.length ? addId : props.id)?.focus()
}
</script>

<template>
  <fieldset class="grid gap-3" :aria-describedby="error ? `${id}-hint ${errorId}` : `${id}-hint`">
    <legend class="mb-1 text-sm font-medium text-foreground">
      {{ t('sso.settings.mapping.legend') }}
    </legend>
    <p :id="`${id}-hint`" class="-mt-1 text-sm text-muted-foreground">
      {{ t('sso.settings.mapping.hint') }}
    </p>
    <ul v-if="rows.length" class="grid gap-3">
      <li v-for="(row, index) in rows" :key="index" class="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
        <UiFormField :id="rowId(index)" v-slot="field" :label="t('sso.settings.mapping.value')">
          <UiInput v-bind="field" v-model="row.value" autocomplete="off" autocapitalize="none" spellcheck="false" :invalid="Boolean(error)" />
        </UiFormField>
        <UiFormField :id="`${id}-role-${index}`" v-slot="field" :label="t('sso.settings.mapping.role')">
          <UiSelect v-bind="field" v-model="row.role" :options="roleOptions" />
        </UiFormField>
        <UiButton
          variant="ghost"
          size="icon"
          :aria-label="t('sso.settings.mapping.remove', { value: row.value || t('sso.settings.mapping.row', { number: index + 1 }) })"
          @click="remove(index)"
        >
          <Trash2 aria-hidden="true" />
        </UiButton>
      </li>
    </ul>
    <p v-if="error" :id="errorId" class="text-sm font-medium text-destructive">
      {{ error }}
    </p>
    <div>
      <UiButton :id="rows.length ? addId : id" variant="outline" size="sm" :disabled="rows.length >= SSO_GROUPS_MAX" @click="add">
        <Plus aria-hidden="true" />
        {{ t('sso.settings.mapping.add') }}
      </UiButton>
    </div>
  </fieldset>
</template>
