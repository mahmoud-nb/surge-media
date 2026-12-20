<script setup lang="ts">
/**
 * Fiche d'un webhook (.claude/architecture-webhooks.md § 11) : état, abonnements, envoi de test (résultat affiché sur
 * place), pause et reprise (puis renvoi des échecs des 7 derniers jours), rotation du secret, modification,
 * suppression, historique des livraisons (filtres Toutes, Échecs, En attente ; 50 par page). Le secret d'une création
 * ou d'une rotation s'affiche une fois, avec un exemple de vérification.
 */
import { Pause, Pencil, Play, RefreshCw, RotateCcw, Send, Trash2 } from '@lucide/vue'
import { WEBHOOK_DELIVERY_FILTERS, type WebhookDeliveryFilter } from '#shared/schemas/webhooks'

definePageMeta({ layout: 'admin' })

const { t, locale } = useI18n()
const route = useRoute()
const { $api } = useNuxtApp()
const reauth = useReauth()
const flashStore = useFlash()
const { eventsSummary, stateLabel, stateVariant, reasonLabel, deliveryStatusLabel, deliveryStatusVariant, deliveryErrorLabel, eventLabel, webhookErrorMessage } = useWebhookLabels()

const projectId = computed(() => String(route.params.id))
const webhookId = computed(() => String(route.params.webhookId))
const listPath = computed(() => `/admin/projects/${projectId.value}/webhooks`)
const basePath = computed(() => `${listPath.value}/${webhookId.value}`)

const { data: projectData, error: projectError } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (projectError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const { data, error, refresh } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Webhook not found', fatal: true })
}
if (error.value?.statusCode === 403 && apiError(error.value).code !== 'PROJECT_ARCHIVED') {
  throw createError({ statusCode: 403, statusMessage: 'Forbidden', fatal: true })
}

const project = computed(() => projectData.value?.project)
const webhook = computed(() => data.value?.webhook)
const service = computed(() => data.value?.service)
const state = computed(() => (webhook.value ? webhookState(webhook.value) : 'active'))
/** Envoi, rotation et renvoi demandent le service actif et la clé de chiffrement. */
const canSend = computed(() => Boolean(service.value?.enabled && !service.value.keyMissing))
useSeoMeta({ title: () => (webhook.value ? t('webhooks.detail.metaTitle', { url: webhook.value.url }) : t('webhooks.title')) })

// ─── Message de retour et secret montré une fois ───────────────────────────────
interface StatusMessage { variant: 'success' | 'info' | 'warning' | 'error', message: string }
const flash = flashStore.consume()
const revealedSecret = ref<string | null>(typeof flash?.payload?.secret === 'string' ? flash.payload.secret : null)
const status = ref<StatusMessage | null>(flash && !revealedSecret.value ? { variant: flash.variant, message: flash.message } : null)
const secretPanel = useTemplateRef<{ focus: () => void }>('secretPanel')

const VERIFY_SNIPPET = `import { Webhook } from 'standardwebhooks'

const webhook = new Webhook(process.env.SURGE_MEDIA_WEBHOOK_SECRET)

const event = webhook.verify(rawBody, {
  'webhook-id': request.headers['webhook-id'],
  'webhook-timestamp': request.headers['webhook-timestamp'],
  'webhook-signature': request.headers['webhook-signature'],
})`

// ─── Envoi de test ─────────────────────────────────────────────────────────────
type TestResult = { ok: boolean, status: number | null, durationMs: number, error: string | null, response: string | null }
const testing = ref(false)
const testResult = ref<TestResult | null>(null)
const testError = ref('')

async function sendTest() {
  if (testing.value) return
  testing.value = true
  testResult.value = null
  testError.value = ''
  try {
    const { result } = await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/test`, { method: 'POST' })
    testResult.value = result
    await Promise.all([refresh(), refreshDeliveries()])
  }
  catch (err) {
    testError.value = webhookErrorMessage(err)
  }
  finally {
    testing.value = false
  }
}

function testSummary(result: TestResult): string {
  if (result.ok) return t('webhooks.test.success', { status: result.status ?? '', duration: result.durationMs })
  if (result.status !== null) return t('webhooks.test.httpFailure', { status: result.status, duration: result.durationMs })
  return t('webhooks.test.failure', { error: deliveryErrorLabel(result.error ?? 'connection') })
}

// ─── Pause et reprise ──────────────────────────────────────────────────────────
const toggling = ref(false)
/** Après une reprise : proposer de renvoyer les échecs des 7 derniers jours. */
const offerRetry = ref(false)

async function toggleEnabled() {
  if (!webhook.value || toggling.value) return
  const enable = !webhook.value.enabled
  toggling.value = true
  status.value = null
  try {
    await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}`, { method: 'PATCH', body: { enabled: enable } })
    await refresh()
    offerRetry.value = enable
    status.value = { variant: 'success', message: enable ? t('webhooks.detail.resumed') : t('webhooks.detail.paused') }
  }
  catch (err) {
    status.value = { variant: 'error', message: webhookErrorMessage(err) }
  }
  finally {
    toggling.value = false
  }
}

const retryingFailed = ref(false)
async function retryFailed() {
  if (retryingFailed.value) return
  retryingFailed.value = true
  try {
    const { count } = await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/deliveries/retry-failed`, { method: 'POST' })
    offerRetry.value = false
    status.value = { variant: count ? 'success' : 'info', message: t('webhooks.detail.retriedFailed', { count }, count) }
    await Promise.all([refresh(), refreshDeliveries()])
  }
  catch (err) {
    status.value = { variant: 'error', message: webhookErrorMessage(err) }
  }
  finally {
    retryingFailed.value = false
  }
}

// ─── Rotation du secret ────────────────────────────────────────────────────────
const rotateOpen = ref(false)
const rotating = ref(false)
const rotateError = ref('')

async function confirmRotate() {
  if (rotating.value) return
  rotating.value = true
  rotateError.value = ''
  try {
    const result = await reauth.run(() => $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/secret`, { method: 'POST' }))
    rotateOpen.value = false
    status.value = null
    revealedSecret.value = result.secret
    await refresh()
    await nextTick()
    secretPanel.value?.focus()
  }
  catch (err) {
    if (!isReauthCancelled(err)) rotateError.value = webhookErrorMessage(err)
  }
  finally {
    rotating.value = false
  }
}

// ─── Suppression ───────────────────────────────────────────────────────────────
const removeOpen = ref(false)
const removing = ref(false)
const removeError = ref('')

async function confirmRemove() {
  if (removing.value || !webhook.value) return
  removing.value = true
  removeError.value = ''
  try {
    await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}`, { method: 'DELETE' })
    flashStore.set({ variant: 'success', message: t('webhooks.detail.removed', { url: webhook.value.url }) })
    removeOpen.value = false
    await navigateTo(listPath.value)
  }
  catch (err) {
    removeError.value = webhookErrorMessage(err)
  }
  finally {
    removing.value = false
  }
}

// ─── Historique des livraisons ────────────────────────────────────────────────
const filter = computed<WebhookDeliveryFilter>(() => {
  const value = String(route.query.filter ?? 'all')
  return (WEBHOOK_DELIVERY_FILTERS as readonly string[]).includes(value) ? value as WebhookDeliveryFilter : 'all'
})
const { data: deliveriesData, error: deliveriesError, refresh: refreshFirstPage } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/deliveries?filter=${filter.value}`)

type Delivery = NonNullable<typeof deliveriesData.value>['deliveries'][number]
const extra = ref<Delivery[]>([])
const nextCursor = ref<string | null>(null)
watch(deliveriesData, (value) => {
  extra.value = []
  nextCursor.value = value?.nextCursor ?? null
}, { immediate: true })
const deliveries = computed<Delivery[]>(() => [...(deliveriesData.value?.deliveries ?? []), ...extra.value])

async function refreshDeliveries() {
  await refreshFirstPage()
}

const loadingMore = ref(false)
const moreError = ref('')
async function loadMore() {
  if (!nextCursor.value || loadingMore.value) return
  loadingMore.value = true
  moreError.value = ''
  try {
    const page = await $api(`/api/admin/projects/${projectId.value}/webhooks/${webhookId.value}/deliveries`, { query: { filter: filter.value, cursor: nextCursor.value } })
    extra.value = [...extra.value, ...page.deliveries]
    nextCursor.value = page.nextCursor
  }
  catch (err) {
    moreError.value = webhookErrorMessage(err)
  }
  finally {
    loadingMore.value = false
  }
}

const FILTER_LABELS: Record<WebhookDeliveryFilter, string> = { all: 'webhooks.deliveries.filters.all', failed: 'webhooks.deliveries.filters.failed', queued: 'webhooks.deliveries.filters.queued' }
function filterLink(value: WebhookDeliveryFilter) {
  return { path: basePath.value, query: value === 'all' ? {} : { filter: value } }
}

/** Lien vers le média concerné (sauf suppression définitive : la fiche n'existe plus). */
function mediaLink(delivery: Delivery): string | null {
  return delivery.mediaId && delivery.type !== 'media.deleted' ? `/admin/media/${delivery.mediaId}` : null
}
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UiAlert v-if="projectError" variant="error" live="assertive" :title="t('projects.overview.loadError')" />

    <template v-else-if="project">
      <AdminProjectHeader :project="project" :scopes="projectData?.scopes ?? []" />

      <UiAlert v-if="error" variant="error" live="assertive" :title="t('webhooks.loadError')">
        <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
          {{ t('common.retry') }}
        </UiButton>
      </UiAlert>

      <div v-else-if="webhook && service" class="grid gap-8">
        <!-- En-tête -->
        <div class="grid gap-3">
          <NuxtLink :to="listPath" class="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {{ t('webhooks.backToList') }}
          </NuxtLink>
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="grid min-w-0 gap-1">
              <h2 class="font-mono text-lg font-semibold break-all text-foreground">
                {{ webhook.url }}
              </h2>
              <p v-if="webhook.description" class="text-sm text-muted-foreground">
                {{ webhook.description }}
              </p>
            </div>
            <UiBadge :variant="stateVariant(state)">
              {{ stateLabel(state) }}
            </UiBadge>
          </div>
        </div>

        <AdminWebhookServiceAlert :service="service" />
        <UiAlert v-if="!service.keyMissing && !data?.secretReadable" variant="error" :title="t('webhooks.detail.secretUnreadableTitle')">
          {{ t('webhooks.detail.secretUnreadable') }}
        </UiAlert>
        <UiAlert v-if="webhook.disabledReason" variant="warning" :title="t('webhooks.detail.disabledTitle')">
          {{ reasonLabel(webhook.disabledReason) }}
          {{ t('webhooks.detail.disabledNext') }}
        </UiAlert>

        <AdminSecretPanel
          v-if="revealedSecret"
          ref="secretPanel"
          :title="t('webhooks.secret.title')"
          :description="t('webhooks.secret.description')"
          :label="t('webhooks.secret.label')"
          :value="revealedSecret"
          :notice="t('webhooks.secret.once')"
          secret
        >
          <div class="grid gap-2">
            <p class="text-sm text-foreground">
              {{ t('webhooks.secret.verifyIntro') }}
            </p>
            <pre tabindex="0" :aria-label="t('webhooks.secret.verifyLabel')" class="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-foreground"><code>{{ VERIFY_SNIPPET }}</code></pre>
            <div>
              <UiCopyButton :value="VERIFY_SNIPPET" :label="t('webhooks.secret.copyExample')" />
            </div>
          </div>
          <p class="text-sm text-foreground">
            {{ t('webhooks.secret.testHint') }}
          </p>
        </AdminSecretPanel>

        <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'">
          {{ status.message }}
          <UiButton v-if="offerRetry && status.variant === 'success'" variant="outline" size="sm" class="mt-2" :loading="retryingFailed" @click="retryFailed">
            <RotateCcw aria-hidden="true" />
            {{ t('webhooks.detail.retryFailed') }}
          </UiButton>
        </UiAlert>

        <!-- Actions -->
        <section aria-labelledby="webhook-actions-title" class="grid gap-4">
          <h3 id="webhook-actions-title" class="sr-only">
            {{ t('webhooks.detail.actions') }}
          </h3>
          <div class="flex flex-wrap gap-3">
            <UiButton :loading="testing" :disabled="!canSend" @click="sendTest">
              <Send aria-hidden="true" />
              {{ t('webhooks.test.send') }}
            </UiButton>
            <UiButton variant="outline" :loading="toggling" :disabled="!service.enabled" @click="toggleEnabled">
              <component :is="webhook.enabled ? Pause : Play" aria-hidden="true" />
              {{ webhook.enabled ? t('webhooks.detail.pause') : t('webhooks.detail.resume') }}
            </UiButton>
            <UiButton variant="outline" :disabled="!canSend" @click="rotateOpen = true">
              <RefreshCw aria-hidden="true" />
              {{ t('webhooks.detail.rotate') }}
            </UiButton>
            <UiButton variant="outline" :to="`${basePath}/edit`">
              <Pencil aria-hidden="true" />
              {{ t('webhooks.detail.edit') }}
            </UiButton>
            <UiButton variant="outline" class="text-destructive" @click="removeOpen = true">
              <Trash2 aria-hidden="true" />
              {{ t('webhooks.detail.remove') }}
            </UiButton>
          </div>

          <div aria-live="polite" class="empty:hidden">
            <UiAlert v-if="testError" variant="error">
              {{ testError }}
            </UiAlert>
            <UiAlert v-else-if="testResult" :variant="testResult.ok ? 'success' : 'error'" :title="t('webhooks.test.resultTitle')">
              <p>{{ testSummary(testResult) }}</p>
              <template v-if="testResult.response">
                <p class="mt-2 text-sm font-medium">
                  {{ t('webhooks.test.response') }}
                </p>
                <pre tabindex="0" :aria-label="t('webhooks.test.response')" class="mt-1 max-h-48 overflow-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-foreground">{{ testResult.response }}</pre>
              </template>
            </UiAlert>
          </div>
        </section>

        <!-- Informations -->
        <section aria-labelledby="webhook-info-title" class="grid gap-3">
          <h3 id="webhook-info-title" class="text-base font-semibold text-foreground">
            {{ t('webhooks.detail.info') }}
          </h3>
          <dl class="grid gap-x-6 gap-y-3 rounded-xl border border-border bg-surface p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div class="grid gap-0.5 sm:col-span-2 lg:col-span-3">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.events') }}
              </dt>
              <dd class="text-foreground">
                {{ eventsSummary(webhook.events) }}
              </dd>
            </div>
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.lastSuccess') }}
              </dt>
              <dd class="text-foreground">
                <NuxtTime v-if="webhook.lastSuccessAt" :datetime="webhook.lastSuccessAt" :locale="locale" date-style="medium" time-style="short" />
                <span v-else>{{ t('webhooks.never') }}</span>
              </dd>
            </div>
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.lastFailure') }}
              </dt>
              <dd class="text-foreground">
                <NuxtTime v-if="webhook.lastFailureAt" :datetime="webhook.lastFailureAt" :locale="locale" date-style="medium" time-style="short" />
                <span v-else>{{ t('webhooks.never') }}</span>
                <span v-if="webhook.failureStreak" class="block text-xs text-muted-foreground">
                  {{ t('webhooks.fields.failureStreak', { count: webhook.failureStreak }, webhook.failureStreak) }}
                </span>
              </dd>
            </div>
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.queued') }}
              </dt>
              <dd class="text-foreground">
                {{ webhook.queued.toLocaleString(locale) }}
              </dd>
            </div>
            <div class="grid gap-0.5">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.createdAt') }}
              </dt>
              <dd class="text-foreground">
                <NuxtTime :datetime="webhook.createdAt" :locale="locale" date-style="medium" time-style="short" />
              </dd>
            </div>
            <div v-if="webhook.previousSecretExpiresAt" class="grid gap-0.5 sm:col-span-2">
              <dt class="text-muted-foreground">
                {{ t('webhooks.fields.previousSecret') }}
              </dt>
              <dd class="text-foreground">
                <i18n-t keypath="webhooks.fields.previousSecretUntil" tag="span" scope="global">
                  <template #date>
                    <NuxtTime :datetime="webhook.previousSecretExpiresAt" :locale="locale" date-style="medium" time-style="short" />
                  </template>
                </i18n-t>
              </dd>
            </div>
          </dl>
        </section>

        <!-- Historique -->
        <section aria-labelledby="webhook-deliveries-title" class="grid gap-4">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div class="grid gap-1">
              <h3 id="webhook-deliveries-title" class="text-base font-semibold text-foreground">
                {{ t('webhooks.deliveries.title') }}
              </h3>
              <p class="text-sm text-muted-foreground">
                {{ t('webhooks.deliveries.description') }}
              </p>
            </div>
            <nav :aria-label="t('webhooks.deliveries.filterLabel')">
              <ul class="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
                <li v-for="value in WEBHOOK_DELIVERY_FILTERS" :key="value">
                  <NuxtLink
                    :to="filterLink(value)"
                    :aria-current="filter === value ? 'page' : undefined"
                    class="block rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
                  >
                    {{ t(FILTER_LABELS[value]) }}
                  </NuxtLink>
                </li>
              </ul>
            </nav>
          </div>

          <UiAlert v-if="deliveriesError" variant="error" :title="t('webhooks.deliveries.loadError')">
            <UiButton variant="outline" size="sm" class="mt-2" @click="refreshDeliveries()">
              {{ t('common.retry') }}
            </UiButton>
          </UiAlert>

          <p v-else-if="deliveries.length === 0" class="rounded-xl border border-dashed border-input bg-surface px-6 py-8 text-center text-muted-foreground">
            {{ t(`webhooks.deliveries.empty.${filter}`) }}
          </p>

          <template v-else>
            <div class="overflow-x-auto rounded-xl border border-border bg-surface" role="region" :aria-label="t('webhooks.deliveries.caption')" tabindex="0">
              <table class="w-full min-w-[56rem] text-left text-sm">
                <caption class="sr-only">
                  {{ t('webhooks.deliveries.caption') }}
                </caption>
                <thead class="border-b border-border text-muted-foreground">
                  <tr>
                    <th scope="col" class="px-4 py-3 font-medium">
                      {{ t('webhooks.deliveries.columns.date') }}
                    </th>
                    <th scope="col" class="px-4 py-3 font-medium">
                      {{ t('webhooks.deliveries.columns.type') }}
                    </th>
                    <th scope="col" class="px-4 py-3 font-medium">
                      {{ t('webhooks.deliveries.columns.media') }}
                    </th>
                    <th scope="col" class="px-4 py-3 font-medium">
                      {{ t('webhooks.deliveries.columns.status') }}
                    </th>
                    <th scope="col" class="px-4 py-3 text-right font-medium">
                      {{ t('webhooks.deliveries.columns.attempts') }}
                    </th>
                    <th scope="col" class="px-4 py-3 text-right font-medium">
                      {{ t('webhooks.deliveries.columns.http') }}
                    </th>
                    <th scope="col" class="px-4 py-3 text-right font-medium">
                      {{ t('webhooks.deliveries.columns.duration') }}
                    </th>
                    <th scope="col" class="px-4 py-3 font-medium">
                      {{ t('webhooks.deliveries.columns.next') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-border">
                  <tr v-for="delivery in deliveries" :key="delivery.id">
                    <th scope="row" class="px-4 py-3 align-top font-normal whitespace-nowrap">
                      <NuxtLink :to="`${basePath}/deliveries/${delivery.id}`" class="font-medium text-primary underline-offset-4 hover:underline">
                        <NuxtTime :datetime="delivery.createdAt" :locale="locale" date-style="medium" time-style="medium" />
                      </NuxtLink>
                    </th>
                    <td class="px-4 py-3 align-top">
                      <span class="block text-foreground">{{ eventLabel(delivery.type) }}</span>
                      <code class="text-xs text-muted-foreground">{{ delivery.type }}</code>
                    </td>
                    <td class="px-4 py-3 align-top">
                      <NuxtLink v-if="mediaLink(delivery)" :to="mediaLink(delivery)!" class="font-mono text-xs text-primary underline-offset-4 hover:underline">
                        {{ delivery.mediaId }}
                      </NuxtLink>
                      <span v-else-if="delivery.mediaId" class="font-mono text-xs text-muted-foreground">{{ delivery.mediaId }}</span>
                      <span v-else class="text-muted-foreground">—</span>
                    </td>
                    <td class="px-4 py-3 align-top">
                      <UiBadge :variant="deliveryStatusVariant(delivery.status)">
                        {{ deliveryStatusLabel(delivery.status) }}
                      </UiBadge>
                      <span v-if="delivery.lastError && delivery.status !== 'SUCCEEDED'" class="mt-1 block text-xs text-muted-foreground">
                        {{ deliveryErrorLabel(delivery.lastError) }}
                      </span>
                    </td>
                    <td class="px-4 py-3 text-right align-top tabular-nums">
                      {{ delivery.attempts }}
                    </td>
                    <td class="px-4 py-3 text-right align-top tabular-nums">
                      {{ delivery.lastStatus ?? '—' }}
                    </td>
                    <td class="px-4 py-3 text-right align-top whitespace-nowrap tabular-nums">
                      {{ delivery.lastDurationMs === null ? '—' : t('webhooks.deliveries.ms', { value: delivery.lastDurationMs.toLocaleString(locale) }) }}
                    </td>
                    <td class="px-4 py-3 align-top whitespace-nowrap">
                      <NuxtTime v-if="delivery.nextAttemptAt" :datetime="delivery.nextAttemptAt" :locale="locale" date-style="short" time-style="short" />
                      <span v-else class="text-muted-foreground">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p class="sr-only" aria-live="polite">
              {{ t('webhooks.deliveries.shown', { count: deliveries.length }, deliveries.length) }}
            </p>
            <UiAlert v-if="moreError" variant="error" live="assertive">
              {{ moreError }}
            </UiAlert>
            <div v-if="nextCursor">
              <UiButton variant="outline" :loading="loadingMore" @click="loadMore">
                {{ t('webhooks.deliveries.loadMore') }}
              </UiButton>
            </div>
          </template>
        </section>
      </div>

      <UiDialog v-model:open="rotateOpen" :title="t('webhooks.rotate.title')" :description="t('webhooks.rotate.description')">
        <UiAlert v-if="rotateError" variant="error" live="assertive">
          {{ rotateError }}
        </UiAlert>
        <template #actions>
          <UiButton variant="outline" autofocus @click="rotateOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton :loading="rotating" @click="confirmRotate">
            {{ t('webhooks.rotate.confirm') }}
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog v-model:open="removeOpen" :title="t('webhooks.remove.title')" :description="t('webhooks.remove.description', { url: webhook?.url ?? '' })">
        <UiAlert v-if="removeError" variant="error" live="assertive">
          {{ removeError }}
        </UiAlert>
        <template #actions>
          <UiButton variant="outline" autofocus @click="removeOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton variant="destructive" :loading="removing" @click="confirmRemove">
            {{ t('webhooks.remove.confirm') }}
          </UiButton>
        </template>
      </UiDialog>
    </template>
  </div>
</template>
