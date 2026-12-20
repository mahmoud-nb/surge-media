<script setup lang="ts">
/** Modification d'un webhook : URL, description, abonnements (le secret ne change pas ici). */
import type { CreateWebhookInput } from '#shared/schemas/webhooks'

definePageMeta({ layout: 'admin' })

const { t } = useI18n()
const route = useRoute()
const { $api } = useNuxtApp()
const flash = useFlash()
const { webhookErrorMessage } = useWebhookLabels()

const projectId = computed(() => String(route.params.id))
const webhookId = computed(() => String(route.params.webhookId))
const detailPath = computed(() => `/admin/projects/${projectId.value}/webhooks/${webhookId.value}`)

const { data: projectData, error: projectError } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (projectError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const { data, error } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Webhook not found', fatal: true })
}
if (error.value?.statusCode === 403 && apiError(error.value).code !== 'PROJECT_ARCHIVED') {
  throw createError({ statusCode: 403, statusMessage: 'Forbidden', fatal: true })
}

const project = computed(() => projectData.value?.project)
const webhook = computed(() => data.value?.webhook)
useSeoMeta({ title: () => (webhook.value ? t('webhooks.edit.metaTitle', { url: webhook.value.url }) : t('webhooks.title')) })

const submitting = ref(false)
const serverError = ref('')
const formRef = useTemplateRef<{ urlError: (code: string) => void }>('form')
const URL_ERRORS = ['WEBHOOK_URL_INVALID', 'WEBHOOK_URL_INSECURE', 'WEBHOOK_URL_FORBIDDEN']

async function onSubmit(input: CreateWebhookInput) {
  submitting.value = true
  serverError.value = ''
  try {
    await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}`, { method: 'PATCH', body: { url: input.url, description: input.description ?? null, events: input.events } })
    flash.set({ variant: 'success', message: t('webhooks.edit.saved') })
    await navigateTo(detailPath.value)
  }
  catch (err) {
    const { code } = apiError(err)
    if (code && URL_ERRORS.includes(code)) formRef.value?.urlError(code)
    else serverError.value = webhookErrorMessage(err)
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UiAlert v-if="projectError" variant="error" live="assertive" :title="t('projects.overview.loadError')" />

    <template v-else-if="project">
      <AdminProjectHeader :project="project" :scopes="projectData?.scopes ?? []" />

      <div class="mx-auto grid max-w-3xl gap-6">
        <div class="grid gap-1">
          <NuxtLink :to="detailPath" class="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {{ t('webhooks.backToWebhook') }}
          </NuxtLink>
          <h2 class="text-lg font-semibold text-foreground">
            {{ t('webhooks.edit.title') }}
          </h2>
        </div>

        <UiAlert v-if="error" variant="error" live="assertive" :title="t('webhooks.loadError')" />

        <AdminWebhookForm
          v-else-if="webhook"
          ref="form"
          :initial="webhook"
          :submit-label="t('common.save')"
          :submitting="submitting"
          :server-error="serverError"
          :internal-networks="data?.service.internalNetworks"
          @submit="onSubmit"
          @cancel="navigateTo(detailPath)"
        />
      </div>
    </template>
  </div>
</template>
