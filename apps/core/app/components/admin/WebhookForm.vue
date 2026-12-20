<script setup lang="ts">
/**
 * Formulaire d'un webhook (création et modification) : URL, description, abonnements (« Tous les événements », y
 * compris ceux ajoutés plus tard, ou cases groupées). Validé avec le schéma partagé avec l'API ; les erreurs du serveur
 * sur l'URL (forme, http://, adresse interne) s'affichent sous le champ.
 */
import { createWebhookSchema, type CreateWebhookInput } from '#shared/schemas/webhooks'
import type { WebhookSubscribableType } from '#shared/utils/webhooks'

const props = defineProps<{
  /** Valeurs de départ (modification). */
  initial?: { url: string, description: string | null, events: readonly string[] | '*' }
  submitLabel: string
  submitting?: boolean
  /** Erreur générale déjà traduite (hors champ). */
  serverError?: string
  /** Réseaux internes ouverts par l'exploitant : http:// permis vers eux. */
  internalNetworks?: boolean
}>()

const emit = defineEmits<{ submit: [input: CreateWebhookInput], cancel: [] }>()

const { t } = useI18n()
const { eventLabel, eventDescription } = useWebhookLabels()

const formId = useId()
const firstEventId = `${formId}-event-first`
const FIELD_IDS = reactive({
  url: `${formId}-url`,
  description: `${formId}-description`,
  events: `${formId}-mode`,
})

const startEvents = props.initial?.events
const form = reactive({
  url: props.initial?.url ?? '',
  description: props.initial?.description ?? '',
  mode: (startEvents === undefined || startEvents === '*' ? 'all' : 'selected') as 'all' | 'selected',
  selected: (startEvents && startEvents !== '*' ? [...startEvents] : []) as WebhookSubscribableType[],
})

const { validate, message, clear, setError } = useFormValidation(createWebhookSchema, FIELD_IDS)

// Le focus d'une erreur d'abonnement va à la première case quand le choix est « certains événements ».
watch(() => form.mode, (mode) => {
  FIELD_IDS.events = mode === 'selected' ? firstEventId : `${formId}-mode`
  clear('events')
}, { immediate: true })

const modeOptions = computed(() => [
  { value: 'all' as const, label: t('webhooks.form.modeAll'), description: t('webhooks.form.modeAllHint') },
  { value: 'selected' as const, label: t('webhooks.form.modeSelected'), description: t('webhooks.form.modeSelectedHint') },
])

/** Une liste de cases par groupe, liée à la même sélection. */
const groups = computed(() => WEBHOOK_EVENT_GROUPS.map((group, index) => ({
  key: group.key,
  id: index === 0 ? firstEventId : undefined,
  options: group.types.map(type => ({ value: type, label: eventLabel(type), description: eventDescription(type) })),
  model: computed({
    get: () => form.selected.filter(type => group.types.includes(type)),
    set: (values: WebhookSubscribableType[]) => {
      form.selected = [...form.selected.filter(type => !group.types.includes(type)), ...values]
      clear('events')
    },
  }),
})))

function onSubmit() {
  if (props.submitting) return
  const input = validate({
    url: form.url,
    description: form.description,
    events: form.mode === 'all' ? '*' : form.selected,
  })
  if (input) emit('submit', input)
}

/** Erreur du serveur sur l'URL : affichée sous le champ, avec le focus. */
function urlError(code: string) {
  setError('url', `webhooks.errors.${code}`)
}

defineExpose({ urlError })
</script>

<template>
  <form novalidate class="grid gap-6" @submit.prevent="onSubmit">
    <UiAlert v-if="serverError" variant="error" live="assertive">
      {{ serverError }}
    </UiAlert>

    <UiFormField
      :id="FIELD_IDS.url"
      v-slot="field"
      :label="t('webhooks.form.url')"
      :hint="internalNetworks ? t('webhooks.form.urlHintInternal') : t('webhooks.form.urlHint')"
      :error="message('url')"
      required
    >
      <UiInput
        v-bind="field"
        v-model="form.url"
        type="url"
        name="url"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        placeholder="https://"
        :maxlength="WEBHOOK_URL_MAX_LENGTH"
        @input="clear('url')"
      />
    </UiFormField>

    <UiFormField :id="FIELD_IDS.description" v-slot="field" :label="t('webhooks.form.description')" :hint="t('webhooks.form.descriptionHint')" :error="message('description')">
      <UiInput v-bind="field" v-model="form.description" name="description" autocomplete="off" :maxlength="WEBHOOK_DESCRIPTION_MAX_LENGTH" @input="clear('description')" />
    </UiFormField>

    <UiRadioCards
      :id="`${formId}-mode`"
      v-model="form.mode"
      :legend="t('webhooks.form.events')"
      :options="modeOptions"
      :error="form.mode === 'all' ? message('events') : undefined"
      :columns="2"
      required
    />

    <div v-if="form.mode === 'selected'" class="grid gap-5">
      <UiCheckboxGroup
        v-for="group in groups"
        :id="group.id"
        :key="group.key"
        v-model="group.model.value"
        :legend="t(`webhooks.form.groups.${group.key}`)"
        :options="group.options"
        :error="group.id ? message('events') : undefined"
        :columns="group.options.length === 2 ? 2 : 3"
      />
    </div>

    <div class="flex flex-wrap gap-3">
      <UiButton type="submit" :loading="submitting">
        {{ submitLabel }}
      </UiButton>
      <UiButton variant="outline" @click="emit('cancel')">
        {{ t('common.cancel') }}
      </UiButton>
    </div>
  </form>
</template>
