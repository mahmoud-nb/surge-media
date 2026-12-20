<script setup lang="ts">
/**
 * Webhooks d'un projet (.claude/architecture-webhooks.md § 11) : liste des destinations avec leur état (active, en
 * pause, désactivée par le serveur et pourquoi), abonnements, dernier succès, dernier échec, livraisons en attente.
 * Portée project:credentials. Création sur une page à part ; un message de retour s'affiche ici après une suppression.
 */
import { Plus, Webhook } from '@lucide/vue'

definePageMeta({ layout: 'admin' })

const { t, locale } = useI18n()
const route = useRoute()
const { eventsSummary, stateLabel, stateVariant, reasonLabel } = useWebhookLabels()

const projectId = computed(() => String(route.params.id))
const { data: projectData, error: projectError, refresh: refreshProject } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (projectError.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const { data, error, refresh } = await useApiFetch(() => `/api/admin/projects/${projectId.value}/webhooks`)
const archivedError = computed(() => apiError(error.value).code === 'PROJECT_ARCHIVED')
if (error.value?.statusCode === 403 && !archivedError.value) {
  throw createError({ statusCode: 403, statusMessage: 'Forbidden', fatal: true })
}

const project = computed(() => projectData.value?.project)
useSeoMeta({ title: () => (project.value ? t('webhooks.meta.title', { name: project.value.name }) : t('projects.list.title')) })

const flash = useFlash().consume()
const status = ref(flash ? { variant: flash.variant, message: flash.message } : null)
// Arrivée après une suppression : focus sur le titre de la liste, juste au-dessus du message.
onMounted(() => {
  if (flash) document.getElementById('webhooks-list-title')?.focus()
})

async function reload() {
  await Promise.all([refresh(), refreshProject()])
}

const service = computed(() => data.value?.service)
const limitReached = computed(() => (data.value?.webhooks.length ?? 0) >= MAX_WEBHOOK_ENDPOINTS)
const canCreate = computed(() => Boolean(service.value?.enabled && !service.value.keyMissing && !limitReached.value))
const newPath = computed(() => `/admin/projects/${projectId.value}/webhooks/new`)
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UiAlert v-if="projectError" variant="error" live="assertive" :title="t('projects.overview.loadError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="reload()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>

    <template v-else-if="project">
      <AdminProjectHeader :project="project" :scopes="projectData?.scopes ?? []" />

      <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div class="grid max-w-3xl gap-1">
          <h2 class="text-lg font-semibold text-foreground">
            {{ t('webhooks.title') }}
          </h2>
          <p class="text-sm text-muted-foreground">
            {{ t('webhooks.description') }}
          </p>
        </div>
        <UiButton v-if="canCreate" :to="newPath">
          <Plus aria-hidden="true" />
          {{ t('webhooks.new.open') }}
        </UiButton>
      </div>

      <UiAlert v-if="archivedError" variant="info">
        {{ t('webhooks.archived') }}
      </UiAlert>

      <UiAlert v-else-if="error" variant="error" live="assertive" :title="t('webhooks.loadError')">
        <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
          {{ t('common.retry') }}
        </UiButton>
      </UiAlert>

      <template v-else-if="data">
        <AdminWebhookServiceAlert :service="data.service" class="mb-6" />
        <UiAlert v-if="limitReached" variant="warning" class="mb-6">
          {{ t('webhooks.errors.WEBHOOK_LIMIT_REACHED') }}
        </UiAlert>

        <section aria-labelledby="webhooks-list-title">
          <h3 id="webhooks-list-title" tabindex="-1" class="mb-3 text-base font-semibold text-foreground">
            {{ t('webhooks.listTitle', { count: data.webhooks.length, max: MAX_WEBHOOK_ENDPOINTS }, data.webhooks.length) }}
          </h3>

          <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'" class="mb-4">
            {{ status.message }}
          </UiAlert>

          <div v-if="data.webhooks.length === 0" class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-input bg-surface px-6 py-10 text-center">
            <Webhook class="size-8 text-muted-foreground" aria-hidden="true" />
            <p class="max-w-md text-muted-foreground">
              {{ t('webhooks.empty') }}
            </p>
          </div>

          <ul v-else class="grid gap-3">
            <li v-for="webhook in data.webhooks" :key="webhook.id" class="relative grid gap-3 rounded-xl border border-border bg-surface p-4 shadow-xs hover:border-input">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="grid min-w-0 gap-1">
                  <NuxtLink
                    :to="`/admin/projects/${projectId}/webhooks/${webhook.id}`"
                    class="font-mono text-sm font-medium break-all text-foreground after:absolute after:inset-0 hover:text-primary focus-visible:outline-none"
                  >
                    {{ webhook.url }}
                  </NuxtLink>
                  <p v-if="webhook.description" class="text-sm text-muted-foreground">
                    {{ webhook.description }}
                  </p>
                </div>
                <UiBadge :variant="stateVariant(webhookState(webhook))">
                  {{ stateLabel(webhookState(webhook)) }}
                </UiBadge>
              </div>

              <p v-if="webhook.disabledReason" class="text-sm text-destructive">
                {{ reasonLabel(webhook.disabledReason) }}
              </p>

              <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div class="grid gap-0.5 sm:col-span-2">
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
                    {{ t('webhooks.fields.queued') }}
                  </dt>
                  <dd class="text-foreground">
                    {{ webhook.queued.toLocaleString(locale) }}
                  </dd>
                </div>
              </dl>
            </li>
          </ul>
        </section>
      </template>
    </template>
  </div>
</template>
