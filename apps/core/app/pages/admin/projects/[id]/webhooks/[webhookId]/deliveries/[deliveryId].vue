<script setup lang="ts">
/**
 * Détail d'une livraison de webhook (.claude/architecture-webhooks.md § 11) : état, essais, dernière réponse, corps
 * JSON envoyé (bloc de code atteignable au clavier), en-têtes, bouton Renvoyer. L'horodatage et la signature sont
 * recalculés à chaque essai et ne sont pas conservés : les en-têtes les décrivent sans valeur.
 */
import { RotateCcw } from '@lucide/vue'
import { WEBHOOK_MAX_ATTEMPTS } from '#shared/utils/webhooks'

definePageMeta({ layout: 'admin' })

const { t, locale } = useI18n()
const route = useRoute()
const { $api } = useNuxtApp()
const { eventLabel, deliveryStatusLabel, deliveryStatusVariant, deliveryErrorLabel, webhookErrorMessage } = useWebhookLabels()

const projectId = computed(() => String(route.params.id))
const webhookId = computed(() => String(route.params.webhookId))
const detailPath = computed(() => `/admin/projects/${projectId.value}/webhooks/${webhookId.value}`)

const { data: projectData, error: projectError } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (projectError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const { data, error, refresh } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/deliveries/${String(route.params.deliveryId)}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Delivery not found', fatal: true })
}
if (error.value?.statusCode === 403 && apiError(error.value).code !== 'PROJECT_ARCHIVED') {
  throw createError({ statusCode: 403, statusMessage: 'Forbidden', fatal: true })
}

const project = computed(() => projectData.value?.project)
const delivery = computed(() => data.value?.delivery)
useSeoMeta({ title: () => (delivery.value ? t('webhooks.delivery.metaTitle', { type: delivery.value.type }) : t('webhooks.title')) })

/** Corps envoyé, indenté pour la lecture (tel quel s'il n'est pas du JSON). */
const body = computed(() => {
  const raw = delivery.value?.payload ?? ''
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  }
  catch {
    return raw
  }
})

const headers = computed(() => (delivery.value
  ? [
      ['content-type', 'application/json'],
      ['user-agent', 'SurgeMedia-Webhooks'],
      ['webhook-id', delivery.value.messageId],
      ['webhook-timestamp', t('webhooks.delivery.timestampValue')],
      ['webhook-signature', t('webhooks.delivery.signatureValue')],
    ].map(([name, value]) => `${name}: ${value}`).join('\n')
  : ''))

const maxAttempts = WEBHOOK_MAX_ATTEMPTS
const retryable = computed(() => Boolean(delivery.value && !['QUEUED', 'RUNNING'].includes(delivery.value.status)))
const retrying = ref(false)
const status = ref<{ variant: 'success' | 'error', message: string } | null>(null)

async function retry() {
  if (retrying.value) return
  retrying.value = true
  status.value = null
  try {
    await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/deliveries/${String(route.params.deliveryId)}/retry`, { method: 'POST' })
    status.value = { variant: 'success', message: t('webhooks.delivery.retried') }
    await refresh()
  }
  catch (err) {
    status.value = { variant: 'error', message: webhookErrorMessage(err) }
  }
  finally {
    retrying.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UiAlert v-if="projectError" variant="error" live="assertive" :title="t('projects.overview.loadError')" />

    <template v-else-if="project">
      <AdminProjectHeader :project="project" :scopes="projectData?.scopes ?? []" />

      <UiAlert v-if="error" variant="error" live="assertive" :title="t('webhooks.deliveries.loadError')">
        <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
          {{ t('common.retry') }}
        </UiButton>
      </UiAlert>

      <div v-else-if="delivery" class="grid gap-6">
        <div class="grid gap-3">
          <NuxtLink :to="detailPath" class="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {{ t('webhooks.backToWebhook') }}
          </NuxtLink>
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="grid gap-1">
              <h2 class="text-lg font-semibold text-foreground">
                {{ t('webhooks.delivery.title', { type: eventLabel(delivery.type) }) }}
              </h2>
              <p class="text-sm text-muted-foreground">
                <code>{{ delivery.type }}</code> · <code>{{ delivery.messageId }}</code>
              </p>
            </div>
            <UiBadge :variant="deliveryStatusVariant(delivery.status)">
              {{ deliveryStatusLabel(delivery.status) }}
            </UiBadge>
          </div>
        </div>

        <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'">
          {{ status.message }}
        </UiAlert>

        <div>
          <UiButton variant="outline" :loading="retrying" :disabled="!retryable" @click="retry">
            <RotateCcw aria-hidden="true" />
            {{ t('webhooks.delivery.retry') }}
          </UiButton>
          <p v-if="!retryable" class="mt-2 text-sm text-muted-foreground">
            {{ t('webhooks.errors.WEBHOOK_DELIVERY_NOT_RETRYABLE') }}
          </p>
        </div>

        <dl class="grid gap-x-6 gap-y-3 rounded-xl border border-border bg-surface p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ t('webhooks.deliveries.columns.date') }}
            </dt>
            <dd class="text-foreground">
              <NuxtTime :datetime="delivery.createdAt" :locale="locale" date-style="medium" time-style="medium" />
            </dd>
          </div>
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ t('webhooks.deliveries.columns.attempts') }}
            </dt>
            <dd class="text-foreground">
              {{ t('webhooks.delivery.attemptsValue', { count: delivery.attempts, max: maxAttempts }) }}
            </dd>
          </div>
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ t('webhooks.delivery.lastResult') }}
            </dt>
            <dd class="text-foreground">
              <template v-if="delivery.lastStatus !== null">
                {{ t('webhooks.delivery.httpValue', { status: delivery.lastStatus }) }}
              </template>
              <template v-else-if="delivery.lastError">
                {{ deliveryErrorLabel(delivery.lastError) }}
              </template>
              <template v-else>
                —
              </template>
              <span v-if="delivery.lastDurationMs !== null" class="block text-xs text-muted-foreground">
                {{ t('webhooks.deliveries.ms', { value: delivery.lastDurationMs.toLocaleString(locale) }) }}
              </span>
            </dd>
          </div>
          <div class="grid gap-0.5">
            <dt class="text-muted-foreground">
              {{ delivery.finishedAt ? t('webhooks.delivery.finishedAt') : t('webhooks.deliveries.columns.next') }}
            </dt>
            <dd class="text-foreground">
              <NuxtTime v-if="delivery.finishedAt" :datetime="delivery.finishedAt" :locale="locale" date-style="medium" time-style="medium" />
              <NuxtTime v-else-if="delivery.nextAttemptAt" :datetime="delivery.nextAttemptAt" :locale="locale" date-style="medium" time-style="medium" />
              <span v-else>—</span>
            </dd>
          </div>
          <div v-if="delivery.mediaId" class="grid gap-0.5 sm:col-span-2 lg:col-span-4">
            <dt class="text-muted-foreground">
              {{ t('webhooks.deliveries.columns.media') }}
            </dt>
            <dd>
              <NuxtLink v-if="delivery.type !== 'media.deleted'" :to="`/admin/media/${delivery.mediaId}`" class="font-mono text-xs text-primary underline-offset-4 hover:underline">
                {{ delivery.mediaId }}
              </NuxtLink>
              <span v-else class="font-mono text-xs text-muted-foreground">{{ delivery.mediaId }}</span>
            </dd>
          </div>
        </dl>

        <section aria-labelledby="delivery-response-title" class="grid gap-2">
          <h3 id="delivery-response-title" class="text-base font-semibold text-foreground">
            {{ t('webhooks.delivery.response') }}
          </h3>
          <pre v-if="delivery.lastResponse" tabindex="0" :aria-labelledby="'delivery-response-title'" class="max-h-64 overflow-auto rounded-xl border border-border bg-surface p-4 font-mono text-xs whitespace-pre-wrap text-foreground">{{ delivery.lastResponse }}</pre>
          <p v-else class="text-sm text-muted-foreground">
            {{ t('webhooks.delivery.noResponse') }}
          </p>
        </section>

        <section aria-labelledby="delivery-headers-title" class="grid gap-2">
          <h3 id="delivery-headers-title" class="text-base font-semibold text-foreground">
            {{ t('webhooks.delivery.headers') }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t('webhooks.delivery.headersHint') }}
          </p>
          <pre tabindex="0" aria-labelledby="delivery-headers-title" class="overflow-x-auto rounded-xl border border-border bg-surface p-4 font-mono text-xs text-foreground">{{ headers }}</pre>
        </section>

        <section aria-labelledby="delivery-body-title" class="grid gap-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 id="delivery-body-title" class="text-base font-semibold text-foreground">
              {{ t('webhooks.delivery.body') }}
            </h3>
            <UiCopyButton :value="delivery.payload" :label="t('webhooks.delivery.copyBody')" />
          </div>
          <pre tabindex="0" aria-labelledby="delivery-body-title" class="max-h-[32rem] overflow-auto rounded-xl border border-border bg-surface p-4 font-mono text-xs leading-relaxed text-foreground"><code>{{ body }}</code></pre>
        </section>
      </div>
    </template>
  </div>
</template>
