<script setup lang="ts">
/**
 * Nouveau webhook (.claude/architecture-webhooks.md § 11) : URL, description, abonnements. Le secret `whsec_…` n'est
 * rendu qu'une fois : mot de passe récent exigé (comme une clé secrète), puis la fiche du webhook l'affiche avec un
 * exemple de vérification et propose d'envoyer un test.
 */
import type { CreateWebhookInput } from '#shared/schemas/webhooks'

definePageMeta({ layout: 'admin' })

const { t } = useI18n()
const route = useRoute()
const { $api } = useNuxtApp()
const flash = useFlash()
const reauth = useReauth()
const { webhookErrorMessage } = useWebhookLabels()

const projectId = computed(() => String(route.params.id))
const listPath = computed(() => `/admin/projects/${projectId.value}/webhooks`)

const { data: projectData, error: projectError } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (projectError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const { data, error } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks`)
if (error.value?.statusCode === 403 && apiError(error.value).code !== 'PROJECT_ARCHIVED') {
  throw createError({ statusCode: 403, statusMessage: 'Forbidden', fatal: true })
}

const project = computed(() => projectData.value?.project)
useSeoMeta({ title: () => (project.value ? t('webhooks.new.metaTitle', { name: project.value.name }) : t('projects.list.title')) })

const service = computed(() => data.value?.service)
const blocked = computed(() => Boolean(error.value || !service.value?.enabled || service.value.keyMissing || (data.value?.webhooks.length ?? 0) >= MAX_WEBHOOK_ENDPOINTS))

const submitting = ref(false)
const serverError = ref('')
const formRef = useTemplateRef<{ urlError: (code: string) => void }>('form')

const URL_ERRORS = ['WEBHOOK_URL_INVALID', 'WEBHOOK_URL_INSECURE', 'WEBHOOK_URL_FORBIDDEN']

async function onSubmit(input: CreateWebhookInput) {
  submitting.value = true
  serverError.value = ''
  try {
    const result = await reauth.run(() => $api(`/api/admin/projects/${projectId.value}/webhooks`, { method: 'POST', body: input }))
    flash.set({ variant: 'success', message: t('webhooks.new.created'), payload: { secret: result.secret } })
    await navigateTo(`${listPath.value}/${result.webhook.id}`)
  }
  catch (err) {
    if (isReauthCancelled(err)) return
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
          <NuxtLink :to="listPath" class="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {{ t('webhooks.backToList') }}
          </NuxtLink>
          <h2 class="text-lg font-semibold text-foreground">
            {{ t('webhooks.new.title') }}
          </h2>
          <p class="text-sm text-muted-foreground">
            {{ t('webhooks.new.description') }}
          </p>
        </div>

        <template v-if="blocked">
          <AdminWebhookServiceAlert v-if="service" :service="service" />
          <UiAlert v-if="service?.enabled && !service.keyMissing" variant="warning">
            {{ error ? t('webhooks.archived') : t('webhooks.errors.WEBHOOK_LIMIT_REACHED') }}
          </UiAlert>
        </template>

        <AdminWebhookForm
          v-else
          ref="form"
          :submit-label="t('webhooks.new.submit')"
          :submitting="submitting"
          :server-error="serverError"
          :internal-networks="service?.internalNetworks"
          @submit="onSubmit"
          @cancel="navigateTo(listPath)"
        />
      </div>
    </template>
  </div>
</template>
